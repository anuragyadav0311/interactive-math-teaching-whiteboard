import type {BankSelection,BankSource} from './questionBankClient.ts'
import type {StudentWorksheetProjection,TeacherKeyProjection} from './practicePublication.ts'

function attribution(source:BankSource):string[]{
  if(source.rights.startsWith('CC BY-SA '))return ['Adapted exercise | CC BY-SA 4.0 International','License: https://creativecommons.org/licenses/by-sa/4.0/','Original: '+source.url]
  if(source.rights.startsWith('CC BY 1.0 '))return ['Adapted exercise | CC BY 1.0 Generic','License: https://creativecommons.org/licenses/by/1.0/','Original: '+source.url]
  if(source.rights.startsWith('CC BY 4.0 International; translated question'))return ['Translated exercise | CC BY 4.0 International','License: https://creativecommons.org/licenses/by/4.0/','Original: '+source.url]
  if(source.rights.startsWith('CC BY '))return ['Adapted exercise | CC BY 3.0 HK','License: https://creativecommons.org/licenses/by/3.0/hk/','Original: '+source.url]
  return []
}
// Native PDF text cannot show accents as searchable text. Preserve the exact
// spelling in the private source metadata and use recognizable ASCII author
// transliteration in the printable citation.
const printableAuthor=(author:string)=>author.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[–—]/g,'-')
export function bankStudentProjection(value:BankSelection):StudentWorksheetProjection{
  return {kind:'student',questions:value.questions.map((q,i)=>({number:i+1,lines:[...q.question,`Source: ${q.source.title}`,`Author: ${printableAuthor(q.source.author)}`,`${q.source.edition}; ${q.locator}.`,...attribution(q.source)]}))}
}
export function bankTeacherProjection(value:BankSelection):TeacherKeyProjection{
  const student=bankStudentProjection(value)
  return {kind:'teacher',summary:'Stored question bank | '+value.tier+' | '+value.questions.length+' of '+value.requested+' requested',questions:value.questions.map((q,i)=>({number:i+1,questionLines:student.questions[i].lines,keyLines:[...q.answer,q.verification,...(q.review_note?[q.review_note]:[]),q.source.rights]}))}
}
