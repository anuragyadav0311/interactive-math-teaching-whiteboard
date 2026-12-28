import type {BankSelection} from './questionBankClient.ts'
import type {StudentWorksheetProjection,TeacherKeyProjection} from './practicePublication.ts'

export function bankStudentProjection(value:BankSelection):StudentWorksheetProjection{
  return {kind:'student',questions:value.questions.map((q,i)=>({number:i+1,lines:[...q.question,`Source: ${q.source.title}`,`Author: ${q.source.author.replace(/[–—]/g,'-')}`,`${q.source.edition}; ${q.locator}.`]}))}
}
export function bankTeacherProjection(value:BankSelection):TeacherKeyProjection{
  const student=bankStudentProjection(value)
  return {kind:'teacher',summary:'Stored question bank | '+value.tier,questions:value.questions.map((q,i)=>({number:i+1,questionLines:student.questions[i].lines,keyLines:[...q.answer,q.verification,...(q.review_note?[q.review_note]:[]),q.source.rights]}))}
}
