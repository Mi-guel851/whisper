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
import { AuthBackground, AuthBrand, AuthButton, AuthGlass, AuthHeading, EdgeGlow, GlassCard, GlowInput } from '@/components/ui';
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
 return <AuthGlass><Screen><AuthBackground />
  <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
   <View style={styles.card}><EdgeGlow animated radius={24} intensity={0.68}><GlassCard radius={24} padding={24} noShadow>
    <View style={styles.header}><BackButton onPress={()=>router.back()}/><AuthBrand compact /></View>
    <AuthHeading title="Change password" subtitle="Keep your Whisper account secure. Confirm your current password, then choose a new one." />
    <View style={{gap:16, marginTop:24}}>
     <GlowInput label="Current password" icon="lock-closed-outline" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" editable={!busy}/>
     <GlowInput label="New password" icon="key-outline" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" editable={!busy}/>
     <PasswordStrength password={next}/>
     <GlowInput label="Confirm new password" icon="shield-checkmark-outline" value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" editable={!busy} onSubmitEditing={()=>void save()}/>
     {error?<Text accessibilityRole="alert" style={styles.error}>{error}</Text>:null}
     <AuthButton label="Update password" loading={busy} disabled={busy || !current || !next || !confirm} onPress={()=>void save()}/>
     <Pressable accessibilityRole="link" onPress={()=>router.push('/forgot-password')}><Text style={styles.link}>Forgot your password? Use your recovery phrase</Text></Pressable>
    </View>
   </GlassCard></EdgeGlow></View>
  </ScrollView>
 </Screen></AuthGlass>;

}
const makeStyles=()=>StyleSheet.create({header:{flexDirection:'row',alignItems:'center',gap:12,marginBottom:20},card:{width:'100%',maxWidth:448,alignSelf:'center'},content:{flexGrow:1,justifyContent:'center',padding:20,paddingVertical:32},error:{color:COLORS.danger,fontSize:13,lineHeight:19},link:{color:COLORS.purple,paddingVertical:12,textAlign:'center',fontSize:13}});
