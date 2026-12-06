import { mkdir,writeFile } from 'node:fs/promises';
import { VARIANTS,renderStarlingSvg } from './starling.mjs';
import './flock-stage.mjs'; // registers the shaded plumage that 'full' detail (56px and up) draws

const dir=new URL('./assets/',import.meta.url);
await mkdir(dir,{recursive:true});
for(const variant of VARIANTS){
  await writeFile(new URL(variant+'.svg',dir),renderStarlingSvg({variant,size:128,label:variant+' starling',idPrefix:variant+'-'})+'\n');
}
// The tab icon: the bold icon level in the night palette, flat colours only, so it survives 16 pixels.
await writeFile(new URL('favicon.svg',dir),renderStarlingSvg({variant:'cobalt',size:24,detail:'mini',theme:'dark',idPrefix:'fav-'})+'\n');
// The skill icon Antigravity and Codex draw in their menus: the same bold bird, at the 128 pixels both ask for.
const skillAssets=new URL('../.agents/skills/starling-swarm/assets/',import.meta.url);
await mkdir(skillAssets,{recursive:true});
await writeFile(new URL('starling.svg',skillAssets),renderStarlingSvg({variant:'cobalt',size:128,detail:'mini',theme:'dark',label:'Starling',idPrefix:'skill-'})+'\n');
// One column per harness, one bird per detail level: the shaded plumage, the flat art, the bold icon.
const figures=VARIANTS.map((variant,i)=>
  `<g transform="translate(${8+i*112},0)">${renderStarlingSvg({variant,size:96,decorative:true,idPrefix:variant+'-'})}</g>`+
  `<g transform="translate(${16+i*112},94)">${renderStarlingSvg({variant,size:40,decorative:true})}</g>`+
  `<g transform="translate(${70+i*112},110)">${renderStarlingSvg({variant,size:22,decorative:true})}</g>`
).join('\n');
await writeFile(new URL('characters.svg',dir),`<svg xmlns="http://www.w3.org/2000/svg" width="336" height="136" viewBox="0 0 336 136" role="img" aria-label="Three code-drawn starlings, shown at 96, 40 and 22 pixels">${figures}</svg>\n`);
console.log('Exported native SVG examples to ui/assets/');
