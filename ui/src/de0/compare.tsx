import {useState,useEffect} from "react";
import {createRoot} from "react-dom/client";
import {readBackup,buildBackup,BACKUP_LIMITS,type BackupContent} from "../portable/backup";
import {previewDocument,generateStaticSite} from "../export/static-site";
import {validateProject} from "../project/validate";
import sample from "../workspace/example-project.json";
import {propose,type Direction} from "./design";
import "./study.css";

const initial=validateProject(sample);
if(!initial.ok)throw Error("Invalid example");
const example:BackupContent={project:initial.project,name:"Example website",assets:[]};

function Comparison(){
 const [history,setHistory]=useState([example]),[index,at]=useState(0);
 const [choice,choose]=useState<Direction|"Current">("Current"),[width,size]=useState(960);
 const [doc,render]=useState(""),[message,report]=useState(""),[busy,working]=useState(false);
 const current=history[index]!;
 const [ready,setReady]=useState<{base:BackupContent;choice:typeof choice;next:BackupContent}>();
 useEffect(()=>{
  let active=true;render("");setReady(undefined);report("");
  async function preview(){
   const next={...current,project:choice==="Current"?current.project:propose(current.project,choice)};
   const result=await generateStaticSite({...next,lang:"en",images:next.assets});
   if(!result.ok)throw Error("The website could not be generated.");
   if(active){render(previewDocument(result.site));setReady({base:current,choice,next});}
  }
  preview().catch(e=>{if(active)report(String(e.message))});return ()=>{active=false};
 },[current,choice]);
 async function open(file:File){
  working(true);
  try{if(file.size>BACKUP_LIMITS.maxArchiveBytes)throw Error("Backup too large.");
   const result=await readBackup(new Uint8Array(await file.arrayBuffer()));
   if(!result.ok)throw Error("Choose a valid editable .openweb backup.");
   setHistory([result.content]);at(0);choose("Current");
  }catch(e){report(String(e))}finally{working(false)}
 }
 async function download(){
  const result=await buildBackup(current);
  if(!result.ok){report("Could not create the backup.");return}
  const url=URL.createObjectURL(new Blob([new Uint8Array(result.backup.bytes)]));
  const link=document.createElement("a");link.href=url;link.download="design-copy.openweb";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 return <><h1>Compare website designs</h1><p>Explore a copy of your website. Open an editable backup or try the example.</p><label>Open backup <input disabled={busy} type="file" accept=".openweb" onChange={e=>{const file=e.target.files?.[0];if(file)void open(file)}}/></label>
 <h2>{current.name}</h2><div>{(["Current","Architectural","Editorial"] as const).map(c=><button aria-pressed={choice===c} key={c} onClick={()=>choose(c)}>{c}</button>)}</div>
 <p>{choice==="Current"?"Your current design.":choice==="Editorial"?"Centred serif headings, a narrow reading column and warm paper surfaces.":"Left-aligned headings, wider containers and generous section spacing."}</p>
 <button onClick={()=>size(960)}>Desktop</button><button onClick={()=>size(320)}>Mobile</button>
 <iframe sandbox="" referrerPolicy="no-referrer" title="Website preview" srcDoc={doc} style={{width}}/>
 <button disabled={busy||choice==="Current"||ready?.base!==current||ready?.choice!==choice} onClick={()=>{if(ready){setHistory([...history.slice(0,index+1),ready.next]);at(index+1);choose("Current")}}}>Apply to copy</button>
 <button onClick={()=>choose("Current")}>Cancel preview</button><button disabled={!index} onClick={()=>{at(index-1);choose("Current")}}>Undo</button><button disabled={index===history.length-1} onClick={()=>{at(index+1);choose("Current")}}>Redo</button><button onClick={download}>Download editable copy</button><p role="status">{message}</p></>
}
createRoot(document.getElementById("root")!).render(<Comparison/>);
