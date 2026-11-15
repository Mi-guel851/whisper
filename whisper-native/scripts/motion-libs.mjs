/** Dynamic JNI library names are fixed by Skia's native loader, not R8. */
export function missingMotionAbis(entries, abis) {
  return [...abis].filter(abi => !entries.some(entry => entry.name === `lib/${abi}/librnskia.so` && entry.uncompressedSize > 0));
}
