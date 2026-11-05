import React, { useRef, useState } from 'react';
import { Redirect, router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { BackButton } from '@/components/ui/BackButton';
import { SparkTextInput } from '@/components/ui/SparkTextInput';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { useSession } from '@/lib/session';
import { changeSignedInPassword } from '@/lib/passwordChange';
import { safeErrorMessage } from '@/lib/errors';
import { isOnline } from '@/lib/net';
import { COLORS, useStyles } from '@/lib/theme';
import { useToast } from '@/lib/toast';

export default function ChangePassword() {
 const {userId,loading}=useSession();const styles=useStyles(makeStyles);const {showToast}=useToast();
 const [current,setCurrent]=useState(''),[next,setNext]=useState(''),[confirm,setConfirm]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState('');const locked=useRef(false);
 async function save(){
  if(!userId||locked.current)return;
  if(!isOnline()){setError('Connect to the internet to change your password.');return;}
  if(next!==confirm){setError('Passwords do not match.');return;}
  locked.current=true;setBusy(true);setError('');
  try {await changeSignedInPassword(userId,current,next);setCurrent('');setNext('');setConfirm('');showToast('Password updated. You are still signed in.',{variant:'success'});router.back();}
  catch(err){setError(safeErrorMessage(err,'Could not update your password. Try again.'));}
  finally{locked.current=false;setBusy(false);}
 }
 if(!loading&&!userId)return <Redirect href='/(auth)/login'/>;
 return <Screen padded><View style={styles.header}><BackButton onPress={()=>router.back()}/><Text style={styles.title}>Change password</Text></View>
  <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps='handled' contentContainerStyle={styles.content}>
   <Text style={styles.copy}>Confirm your current password, then choose a new one.</Text>
   <Text style={styles.label}>Current password</Text><SparkTextInput accessibilityLabel='Current password' value={current} onChangeText={setCurrent} secureTextEntry autoCapitalize='none' autoComplete='current-password' style={styles.input}/>
   <Text style={styles.label}>New password</Text><SparkTextInput accessibilityLabel='New password' value={next} onChangeText={setNext} secureTextEntry autoCapitalize='none' autoComplete='new-password' style={styles.input}/>
   <PasswordStrength password={next}/>
   <Text style={styles.label}>Confirm new password</Text><SparkTextInput accessibilityLabel='Confirm new password' value={confirm} onChangeText={setConfirm} secureTextEntry autoCapitalize='none' autoComplete='new-password' style={styles.input}/>
   {error?<Text accessibilityRole='alert' style={styles.error}>{error}</Text>:null}
   <Pressable accessibilityRole='button' disabled={busy} onPress={()=>void save()} style={[styles.button,busy&&{opacity:0.6}]}><Text style={styles.buttonText}>{busy?'Updating…':'Update password'}</Text></Pressable>
   <Pressable accessibilityRole='button' onPress={()=>router.push('/forgot-password')}><Text style={styles.link}>Forgot your password? Use your recovery phrase</Text></Pressable>
  </ScrollView>
 </Screen>;
}
const makeStyles=()=>StyleSheet.create({header:{flexDirection:'row',alignItems:'center',gap:12},title:{fontSize:21,fontWeight:'700',color:COLORS.text},content:{paddingVertical:24,gap:12},copy:{color:COLORS.muted,fontSize:14,lineHeight:21},label:{color:COLORS.text,fontWeight:'600',marginTop:8},input:{color:COLORS.text,backgroundColor:COLORS.surface,borderWidth:1,borderColor:COLORS.border,borderRadius:14,padding:14,fontSize:16},error:{color:COLORS.danger},button:{backgroundColor:COLORS.cyan,padding:15,borderRadius:14,alignItems:'center',marginTop:10},buttonText:{color:'#071018',fontWeight:'700'},link:{color:COLORS.cyan,paddingVertical:18,textAlign:'center'}});
