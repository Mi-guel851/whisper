import React, { useRef } from "react";
import { Redirect } from "expo-router";
export default function VerificationRoute() {
 const request = useRef(String(Date.now()));
 return <Redirect href={{ pathname: "/(tabs)/profile", params: { verification: request.current } }} />;
}
