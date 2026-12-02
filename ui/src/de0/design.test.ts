import {expect,it} from "vitest";
import {propose,contrast,foreground} from "./design";
import {validateProject,serializeProject} from "../project/validate";
import {buildBackup,readBackup} from "../portable/backup";
import {generateStaticSite} from "../export/static-site";
import sample from "../workspace/example-project.json";

it("keeps preview separate and preserves canonical snapshots through backup and export",async()=>{
 const v=validateProject(sample);if(!v.ok)throw Error();
 const before=serializeProject(v.project);
 for(const direction of ["Editorial","Architectural"] as const){
 const next=propose(v.project,direction);
 expect(serializeProject(next)).not.toBe(before);
 expect(serializeProject(propose(v.project,direction))).toBe(serializeProject(next));
 expect(serializeProject(v.project)).toBe(before);
 const content={name:"Example",project:next,assets:[]};
 const backup=await buildBackup(content);if(!backup.ok)throw Error();
 const reopened=await readBackup(backup.backup.bytes);if(!reopened.ok)throw Error();
 expect(serializeProject(reopened.content.project)).toBe(serializeProject(next));
 const exportSite=(project:typeof next)=>generateStaticSite({project,name:"Example",lang:"en",images:[]});
 expect(await exportSite(reopened.content.project)).toEqual(await exportSite(next));
 }
});
it("compares unrounded solids and abstains on unknown backgrounds",()=>{
 expect(contrast("#fff","#000")).toBe(21);
 expect(contrast("#767676","#fff")).toBeGreaterThan(4.5);
 expect(contrast("#777","#fff")).toBeLessThan(4.5);
 expect(foreground("#2563eb")).toBe("#fff");
 expect(foreground("transparent")).toBeUndefined();
 expect(contrast("#ffffff80","bad")).toBeUndefined();
});
it("accepts opaque RGB and requires review for translucent or out-of-range channels",()=>{
 expect(contrast("rgb(255,255,255)","#000f")).toBe(21);
 expect(contrast("rgba(255,255,255,1)","#000000ff")).toBe(21);
 expect(foreground("rgb(256,0,0)")).toBeUndefined();
 expect(foreground("#abcd")).toBeUndefined();
});
