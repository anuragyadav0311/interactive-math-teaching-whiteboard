/** Accept the same bounded index grammar as authoritative native placement.
 * Do not reindex or repair existing elements in the assistance client. */
export function isNativeOrderKey(value:unknown):value is string {
  if(typeof value!=='string'||value.length<2||value.length>64||!/^[A-Za-z]/.test(value)||/[^0-9A-Za-z]/.test(value))return false
  const head=value.charCodeAt(0)
  const size=head>=97?head-97+2:90-head+2
  return value.length>=size&&value!=='A'+'0'.repeat(26)&&!(value.length>size&&value.endsWith('0'))
}
