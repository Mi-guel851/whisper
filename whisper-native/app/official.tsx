import { Redirect } from "expo-router";

/**
 * Legacy official deep link. The official account is a plain regular
 * account, so this route lands on its normal profile.
 */
export default function OfficialRoute() {
  return <Redirect href={{ pathname: "/u", params: { username: "whisper" } }} />;
}
