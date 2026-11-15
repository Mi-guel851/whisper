/** Never use this UI policy as server authorization. */
const INTERNAL = /(?:could not find (?:the )?(?:function|table|relation|schema)|\b(?:public|auth|storage)\.[A-Za-z_]+|\b(?:invalid|unknown|missing) (?:column|relation|schema|database|table|function)|\b(?:failed to execute|unable to prepare|SQLITE_[A-Z_]+|AxiosError|NetworkError|NativeModule|Invariant Violation)|\b(?:42P01|42501|42883|23505|23502|22P02)\b|Cannot read properties|undefined is not a function)|(?:\b(?:PGRST\d*|SQLSTATE|PostgREST|postgres(?:ql)?|SupabaseError|TypeError|ReferenceError|SyntaxError|RangeError)\b|\b(?:relation|column|table|function|schema)\s+["'`\w.]+\s+(?:does not exist|not found)|\b(?:violates? .*constraint|duplicate key value|permission denied for|row.level security|invalid input syntax|foreign key|stack trace|unhandled promise|service_role|exception|failed to fetch.*\/api\/)|(?:^|\n)\s*at\s+\S+\s*\([^\n]+:\d+:\d+\)|\b(?:SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b|\b(?:Error|error):\s|\b(?:ENOENT|ECONNREFUSED|EACCES|ERR_[A-Z_]+)\b)/i;

export const STANDARD_ERROR = "Something went wrong. Please try again.";
export function isInternalDiagnostic(message: string): boolean { return INTERNAL.test(message); }
export function displayMessage(message: unknown, allowDiagnostics = false): string {
  if (typeof message !== "string" || !message.trim()) return STANDARD_ERROR;
  return !allowDiagnostics && isInternalDiagnostic(message) ? STANDARD_ERROR : message;
}
