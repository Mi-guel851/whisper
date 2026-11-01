import { authRequest, supabase } from './supabase';
import { checkPassword, PASSWORD_RULE_MESSAGE } from './passwordStrength';
/** Reauthenticate the same account; provider keys never enter this flow. */
export async function changeSignedInPassword(userId: string, currentPassword: string, nextPassword: string) {
 if(!currentPassword) throw new Error('Enter your current password.');
 if(!checkPassword(nextPassword).valid) throw new Error(PASSWORD_RULE_MESSAGE);
 const {data} = await authRequest('getSession/password-change',()=>supabase.auth.getSession());
 if(data.session?.user.id!==userId || !data.session.user.email) throw new Error('Sign in again before changing your password.');
 const verified = await authRequest('reauthenticate/password-change',()=>supabase.auth.signInWithPassword({email:data.session!.user.email!,password:currentPassword}));
 if(verified.data.user?.id!==userId) throw new Error('Could not verify this account.');
 await authRequest('updateUser/password-change',()=>supabase.auth.updateUser({password:nextPassword}));
}
