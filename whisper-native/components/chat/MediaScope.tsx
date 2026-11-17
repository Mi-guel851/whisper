import { createContext } from "react";
import type { MediaScope } from "@/lib/mediaScope";
export const ChatMediaScopeContext = createContext<MediaScope | null>(null);
