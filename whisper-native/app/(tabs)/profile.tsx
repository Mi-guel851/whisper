import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import ProfileScreen from '@/screens/profile/ProfileScreen';
export default function ProfileTab() {
 const {verification}=useLocalSearchParams<{verification?:string}>();
 return <ProfileScreen verificationRequest={verification}/>;
}
