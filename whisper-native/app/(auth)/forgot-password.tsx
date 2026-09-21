/* Keep the auth-group path and the standalone route on one implementation so
   the login link can never land on a visually different or incomplete reset
   form. The shared screen performs the same recovery-phrase API flow as web. */
export { default } from "../forgot-password";
