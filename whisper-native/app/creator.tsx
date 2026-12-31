import { Redirect } from "expo-router";

/**
 * Legacy Creator Console deep link. There is no console any more: the
 * official account is a plain regular account, so this route lands on its
 * normal profile, exactly like tapping its author row anywhere else.
 */
export default function CreatorRoute() {
  return <Redirect href={{ pathname: "/u", params: { username: "whisper" } }} />;
}
