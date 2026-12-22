import type {LessonScene} from './useLessonSync.ts'
import {fetchLessonFile,imageFileIds} from '../services/lessonFiles.ts'
import type {BinaryFileData} from '@excalidraw/excalidraw/types'
export async function exportPrivateLesson(scene:LessonScene,room:string,files:Readonly<Record<string,BinaryFileData>>,stillCurrent:()=>boolean){
 const ids=imageFileIds(scene.elements as {type?:string;fileId?:unknown}[])
 const attachments:Record<string,string>={},missingFileIds:string[]=[]
 for(const id of ids){
   if(!stillCurrent())throw Error('Room changed')
   const file=files[id]??await fetchLessonFile(room,id)
   if(file?.dataURL)attachments[id]=file.dataURL;else missingFileIds.push(id)
 }
 if(!stillCurrent())throw Error('Room changed')
 const data=JSON.stringify({format:'inkplot-private-board',version:1,room,exportedAt:new Date().toISOString(),scene,attachments,missingFileIds})
 const url=URL.createObjectURL(new Blob([data],{type:'application/json'})),a=document.createElement('a')
 try{a.href=url;a.download='InkPlot-private-board-'+room+'.json';document.body.append(a);a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}
 return missingFileIds.length?'Downloaded a private copy. '+missingFileIds.length+' image file(s) were unavailable and are listed in the export.':'Downloaded a private copy, including all referenced images.'
}
