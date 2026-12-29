import { expect,it } from 'vitest'
import { isNativeOrderKey } from './nativeOrder.ts'
it('admits only bounded pinned fractional-indexing grammar, not repaired or coercible order keys',()=>{
  for(const key of ['a0','a0V','aZ','az','b00','Yzz','Z0','z'+'z'.repeat(26),'z'+'z'.repeat(26)+'V'])expect(isNativeOrderKey(key),key).toBe(true)
  for(const key of [undefined,null,42,{},'','a','b0','a0V0','aø','a0\n','a0 ','A'+'0'.repeat(26),'z'.repeat(65)])expect(isNativeOrderKey(key),String(key)).toBe(false)
})
