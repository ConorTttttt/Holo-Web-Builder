import { FONT_STACKS } from "../project/schema";
import { validateProject, serializeProject, type ValidatedProject } from "../project/validate";

export function luminance(hex: string): number | undefined {
  let bytes: number[];
  const color = hex.trim();
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) {
    const digits = color.length <= 5 ? [...color.slice(1)].map(c => c+c).join("") : color.slice(1);
    bytes = digits.match(/../g)!.map(c => parseInt(c, 16));
    if (bytes.length === 4 && bytes.pop() !== 255) return undefined;
  } else {
    const rgb = /^rgb(a?)\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(1(?:\.0+)?))?\s*\)$/i.exec(color);
    if (!rgb || Boolean(rgb[1]) !== Boolean(rgb[5])) return undefined;
    bytes = rgb.slice(2,5).map(Number);
    if (bytes.some(c => c > 255)) return undefined;
  }
  const channels = bytes.map(byte => {
    const s = byte/255;
    return s <= .04045 ? s/12.92 : ((s+.055)/1.055)**2.4;
  });
  return channels[0]!*.2126 + channels[1]!*.7152 + channels[2]!*.0722;
}

export function contrast(a: string,b: string) {
  const x=luminance(a), y=luminance(b);
  if (x===undefined || y===undefined) return undefined;
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}

export function foreground(fill: string) {
  const black=contrast(fill,"#000"), white=contrast(fill,"#fff");
  if (black===undefined || white===undefined) return undefined;
  return black>=white ? "#000" : "#fff";
}

type Node = {type?:string; attributes?:Record<string,string>; components?:Node[]};
type Rule = {selectors:string[]; style:Record<string,string>};
export type Direction = "Architectural" | "Editorial";

export function propose(base:ValidatedProject, direction:Direction):ValidatedProject {
  const copy=JSON.parse(serializeProject(base)) as {pages:[{frames:[{component:Node}]}];styles:Rule[]};
  const root=copy.pages[0].frames[0].component;
  const reserved=new Set<string>();
  function visit(node:Node, fn:(node:Node)=>void) {
    fn(node);
    node.components?.forEach(child=>visit(child,fn));
  }
  visit(root,node=>{
    if(node.attributes?.id) reserved.add(node.attributes.id);
    const href=node.attributes?.href;
    if(href?.startsWith("#")) reserved.add(href.slice(1));
  });
  const warm=direction==="Editorial";
  const fill=warm?"#f7eedf":"#f3f5f3";
  const presets:Record<string,Record<string,string>>={
    "ow-section":{"background-color":fill,color:foreground(fill)!,"padding-top":warm?"2rem":"4rem","padding-bottom":warm?"2rem":"4rem"},
    "ow-heading":{"font-family":warm?FONT_STACKS.Serif:FONT_STACKS["System sans-serif"],"font-size":warm?"2rem":"2.5rem","text-align":warm?"center":"left"},
    "ow-container":{"max-width":warm?"40rem":"66rem","margin-left":"auto","margin-right":"auto"},
    "ow-paragraph":{"max-width":warm?"36rem":"48rem","line-height":warm?"1.7":"1.5","margin-left":warm?"auto":"0","margin-right":"auto"},
    "ow-columns":{gap:warm?"1rem":"2rem"}
  };
  let sequence=0;
  visit(root,node=>{
    const style=presets[node.type??""];
    if(!style)return;
    let id=node.attributes?.id;
    if(!id){do{id="de-"+(++sequence)}while(reserved.has(id)); reserved.add(id);node.attributes={...node.attributes,id};}
    const matches=copy.styles.filter(rule=>rule.selectors[0]==="#"+id);
    const existing=Object.assign({},...matches.map(r=>r.style));
    const additions=Object.fromEntries(Object.entries(style).filter(([key])=>!(key in existing) && (!(key==="color"||key==="background-color") || !("color" in existing || "background-color" in existing))));
    const last=matches.at(-1);
    if(last) Object.assign(last.style, additions);
    else if(Object.keys(additions).length)copy.styles.push({selectors:["#"+id],style:additions});
  });
  const result=validateProject(copy);
  if(!result.ok)throw Error("This design exceeds the supported project limits.");
  return result.project;
}
