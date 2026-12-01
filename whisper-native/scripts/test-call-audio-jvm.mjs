#!/usr/bin/env node
// Host-JVM test of the exact generated routing implementation. Android service
// and device boundaries are deterministic stubs; this is not a hardware test.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';import {spawnSync} from 'node:child_process';
const require=createRequire(import.meta.url),libs=process.argv[2]||(process.env.KOTLIN_HOME&&path.join(process.env.KOTLIN_HOME,'lib'));
if(!libs||!fs.existsSync(libs))throw Error('Pass Kotlin compiler lib directory or set KOTLIN_HOME.');
const jars=fs.readdirSync(libs).filter(x=>x.endsWith('.jar')).map(x=>path.join(libs,x)),stdlib=jars.filter(x=>/kotlin-stdlib(?:-\d|\.jar)/.test(path.basename(x)));
const generated=require('../plugins/callAudioSources.js')('com.whisper.app');
const routing=generated.slice(generated.indexOf('  private var requestedSpeaker:'),generated.indexOf('  fun startRingback('));
if(!routing.includes('fun setSpeaker('))throw Error('Generated routing boundary missing');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'whisper-call-audio-'));
const files={
'Os.kt':`package android.os
object Build{object VERSION{@JvmField var SDK_INT=35}}
class Looper{companion object{fun getMainLooper()=Looper()}}
object Clock{data class Job(val at:Long,val action:Runnable);var now=0L;val jobs=mutableListOf<Job>()
fun run(ms:Long=0){val end=now+ms;var count=0;while(true){val j=jobs.filter{it.at<=end}.minByOrNull{it.at}?:break;jobs.remove(j);now=j.at;j.action.run();check(++count<2000){"route repair loop"}};now=end}}
class Handler(looper:Looper){fun post(r:Runnable):Boolean{Clock.jobs.add(Clock.Job(Clock.now,r));return true};fun postDelayed(r:Runnable,ms:Long):Boolean{Clock.jobs.add(Clock.Job(Clock.now+ms,r));return true};fun removeCallbacks(r:Runnable){Clock.jobs.removeAll{it.action===r}}}`,
'Context.kt':`package android.content
open class Context(val audio:android.media.AudioManager=android.media.AudioManager()){fun getSystemService(name:String):Any=audio;companion object{const val AUDIO_SERVICE="audio"}}`,
'Activity.kt':`package android.app
class Activity:android.content.Context(){@JvmField var volumeControlStream=-1;fun setVolumeControlStream(value:Int){volumeControlStream=value}}`,
'Annotation.kt':`package android.annotation
annotation class TargetApi(val value:Int)`,
'Log.kt':`package android.util
object Log{fun w(tag:String,message:String,error:Throwable)=0}`,
'Audio.kt':`package android.media
import android.os.*
import java.util.concurrent.Executor
class AudioDeviceInfo(val id:Int,val type:Int){companion object{const val TYPE_BUILTIN_EARPIECE=1;const val TYPE_BUILTIN_SPEAKER=2;const val TYPE_WIRED_HEADSET=3;const val TYPE_WIRED_HEADPHONES=4;const val TYPE_BLUETOOTH_SCO=7;const val TYPE_USB_HEADSET=22;const val TYPE_BLE_HEADSET=26}}
open class AudioDeviceCallback{open fun onAudioDevicesAdded(devices:Array<AudioDeviceInfo>){};open fun onAudioDevicesRemoved(devices:Array<AudioDeviceInfo>){} }
class AudioManager{
fun interface OnCommunicationDeviceChangedListener{fun changed(device:AudioDeviceInfo?)};fun interface OnModeChangedListener{fun changed(mode:Int)}
val routes=mutableMapOf<OnCommunicationDeviceChangedListener,Executor>();val modes=mutableMapOf<OnModeChangedListener,Executor>();val deviceCallbacks=mutableSetOf<AudioDeviceCallback>()
var mode=MODE_NORMAL;set(v){if(field==v)return;field=v;modes.toMap().forEach{(l,e)->e.execute{l.changed(v)}}}
var communicationDevice:AudioDeviceInfo?=null;private set
var isSpeakerphoneOn=false;var refuse=false;var delay=0L;var volumeWrites=0
val availableCommunicationDevices=mutableListOf(AudioDeviceInfo(1,1),AudioDeviceInfo(2,2))
fun setCommunicationDevice(d:AudioDeviceInfo):Boolean{if(refuse)return false;Handler(Looper()).postDelayed({change(d)},delay);return true}
fun change(d:AudioDeviceInfo?){communicationDevice=d;routes.toMap().forEach{(l,e)->e.execute{l.changed(d)}}}
fun clearCommunicationDevice(){change(null)}
fun addOnCommunicationDeviceChangedListener(e:Executor,l:OnCommunicationDeviceChangedListener){routes[l]=e};fun removeOnCommunicationDeviceChangedListener(l:OnCommunicationDeviceChangedListener){routes.remove(l)}
fun addOnModeChangedListener(e:Executor,l:OnModeChangedListener){modes[l]=e};fun removeOnModeChangedListener(l:OnModeChangedListener){modes.remove(l)}
fun registerAudioDeviceCallback(c:AudioDeviceCallback,h:Handler){deviceCallbacks.add(c)};fun unregisterAudioDeviceCallback(c:AudioDeviceCallback){deviceCallbacks.remove(c)}
fun setStreamVolume(s:Int,v:Int,f:Int){volumeWrites++}
companion object{const val MODE_NORMAL=0;const val MODE_IN_CALL=2;const val MODE_IN_COMMUNICATION=3;const val USE_DEFAULT_STREAM_TYPE=-1;const val STREAM_VOICE_CALL=0}}
class ToneGenerator{fun release(){}}`,
'WhisperCallAudio.kt':`package com.whisper.app.calls
import android.app.Activity
import android.content.Context
import android.media.*
import android.os.*
object WhisperCallAudio{
private val handler=Handler(Looper.getMainLooper());private var active=false
private var voiceListener:Any?=null;private fun stopVoiceProximity(){};private fun stopToneNow(){}
${routing}
}`,
'Host.kt':`package com.whisper.app.calls
import android.media.*
import android.os.*
import android.content.Context
import android.app.Activity
fun main(){
val a=AudioManager();val c=Context(a);val activity=Activity();WhisperCallAudio.setActive(c,activity,true);Clock.run()
check(a.mode==3);check(activity.volumeControlStream==0)
a.delay=160;val results=mutableListOf<Boolean>();WhisperCallAudio.setSpeaker(c,true){results.add(it)};Clock.run();check(results.isEmpty());Clock.run(240);check(results==listOf(true));check(a.communicationDevice?.type==2)
println("PASS delayed communication-device confirmation")
a.delay=0;a.change(a.availableCommunicationDevices.first());Clock.run();check(a.communicationDevice?.type==2);a.mode=0;Clock.run();check(a.mode==3)
println("PASS competing legacy route and mode repair")
val wired=AudioDeviceInfo(30,22);a.availableCommunicationDevices.add(wired);WhisperCallAudio.setSpeaker(c,false){check(it)};Clock.run(80);check(a.communicationDevice?.id==30)
a.availableCommunicationDevices.remove(wired);a.deviceCallbacks.toList().forEach{it.onAudioDevicesRemoved(arrayOf(wired))};Clock.run();check(a.communicationDevice?.type==1)
println("PASS headset routing and disconnect fallback")
a.mode=2;Clock.run();check(a.mode==2);check(a.volumeWrites==0);println("PASS cellular priority and user volume preserved")
a.mode=0;Clock.run();a.refuse=true;var refused:Boolean?=null;WhisperCallAudio.setSpeaker(c,true){refused=it};Clock.run();check(refused==false);a.refuse=false
a.delay=300;var ended:Boolean?=null;WhisperCallAudio.setSpeaker(c,true){ended=it};Clock.run();WhisperCallAudio.setActive(c,activity,false);Clock.run(600)
check(ended==false);check(a.routes.isEmpty());check(a.modes.isEmpty());check(a.deviceCallbacks.isEmpty());check(activity.volumeControlStream==-1)
println("PASS refusal, call-end cancellation and listener cleanup")
Build.VERSION.SDK_INT=30;WhisperCallAudio.setActive(c,activity,true);Clock.run();var old:Boolean?=null;WhisperCallAudio.setSpeaker(c,true){old=it};Clock.run();check(old==true);check(a.isSpeakerphoneOn);check(a.routes.isEmpty());WhisperCallAudio.setActive(c,activity,false);Clock.run()
println("PASS legacy Android routing")
}`};
try{for(const[name,source]of Object.entries(files))fs.writeFileSync(path.join(root,name),source);const output=path.join(root,'classes');
const compile=spawnSync('java',['-cp',jars.join(path.delimiter),'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler','-no-stdlib','-no-reflect','-nowarn','-classpath',stdlib.join(path.delimiter),'-d',output,...Object.keys(files).map(name=>path.join(root,name))],{encoding:'utf8',timeout:120000});if(compile.status!==0)throw Error(compile.stdout+compile.stderr);
const run=spawnSync('java',['-cp',[output,...stdlib].join(path.delimiter),'com.whisper.app.calls.HostKt'],{encoding:'utf8',timeout:30000});process.stdout.write(run.stdout);if(run.status!==0)throw Error(run.stderr);console.log('Generated Kotlin routing passed host-JVM checks; physical device testing remains required.');
}finally{fs.rmSync(root,{recursive:true,force:true})}
