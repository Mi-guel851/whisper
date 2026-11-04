"use client";

import Image from "next/image";

export default function Ghost() {
  return (
    <div className="relative flex items-center justify-center">

      <Image
        src="/ghost.png"
        alt="Ghost"
        width={340}
        height={340}
        priority
        className="relative z-10 animate-[float_4s_ease-in-out_infinite]"
      />

      <style jsx>{`
        @keyframes float {
          0% {
            transform: translateY(0px);
          }
          50% {
            transform: translateY(-28px);
          }
          100% {
            transform: translateY(0px);
          }
        }
      `}</style>

    </div>
  );
}