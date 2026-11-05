import { readFileSync } from 'node:fs';


import ts from 'typescript';
import * as settingsApi from 'three-slicer-viewer/settings';

export const modelPath = 'public/Bärenlagerfeuer+Bambu.3mf';
export const gcodePath = 'public/ECC2_0.4_Barenlagerfeuer+Bambu_Generic PETG _0.2_7h17m.gcode';
export function summarizeGcode(text) {
  const roles = {}; let role='unknown', relative=false, e=0, x=0,y=0,z=0,feed=0,travelSeconds=0,extrudeSeconds=0,travelMm=0,lifts=0,moves=0;
  for(const line of text.split(/\r?\n/)) {
    if(line.startsWith(';TYPE:')) role=line.slice(6).trim();
    if(/^M83\b/.test(line)) relative=true;
    if(/^M82\b/.test(line)) relative=false;
    if(!/^(?:G0|G1|G92)\s/.test(line)) continue;
    const args=Object.fromEntries([...line.split(';')[0].matchAll(/([XYZEF])\s*(-?\d*\.?\d+)/g)].map(m=>[m[1],Number(m[2])]));
    if(line.startsWith('G92')) {if('E'in args)e=args.E;continue;}
    const nx=args.X??x,ny=args.Y??y,nz=args.Z??z;
    if('F'in args)feed=args.F/60;
    const distance=Math.hypot(nx-x,ny-y,nz-z);const de='E'in args ? relative?args.E:args.E-e : 0;
    if(distance>0){moves++;if(de>0){extrudeSeconds+=distance/feed;roles[role]=(roles[role]??0)+de;}else{travelMm+=distance;travelSeconds+=distance/feed;if(nz>z)lifts++;}}
    if('E'in args)e=relative?e+args.E:args.E;x=nx;y=ny;z=nz;
  }
  return {rolesExtrudedMm:roles,travelMm,nominalTravelSeconds:travelSeconds,nominalExtrudeSeconds:extrudeSeconds,zUpTravelMoves:lifts,moves,note:'Read-only G0/G1 nominal distance/feed summary; excludes acceleration, macros, arcs, heating and E-only moves. Not a replacement time estimate.'};
}
export function prepare() {
  const text = readFileSync(gcodePath, 'utf8');
  const block = text.split('; CONFIG_BLOCK_START')[1]?.split('; CONFIG_BLOCK_END')[0];
  if (!block) throw new Error('Missing complete config block');
  const raw = Object.fromEntries([...block.matchAll(/^; ([\w]+) = ?(.*)$/gm)].map(m => [m[1], m[2].replace(/\r$/, '')]));

  const schema = JSON.parse(readFileSync(new URL('../../data/config-schema-lean.json', new URL(import.meta.resolve('three-slicer-viewer/settings'))), 'utf8'));
  const decoded = {};
  const selected = {};
  const vectorTypes = new Set(['coFloats','coInts','coBools','coStrings','coPercents','coFloatsOrPercents','coPoints','coEnums','coPointsGroups']);
  const unquote = s => s.startsWith('"') && s.endsWith('"') ? s.slice(1,-1).replace(/\\n/g,'\n').replace(/\\"/g,'"') : s;
  for (const [key, value] of Object.entries(raw)) {
    const type = schema[key]?.type;
    if (vectorTypes.has(type)) {
      const separator = type === 'coStrings' || type === 'coPointsGroups' ? ';' : ',';
      decoded[key] = value.split(new RegExp(`${separator}(?=(?:[^\"]*\"[^\"]*\")*[^\"]*$)`)).map(unquote);
      // Point arrays and machine normal/stealth limits are not filament columns.
      const perFilament = decoded[key].length === 4 && !['coPoints','coPointsGroups'].includes(type) && !key.startsWith('machine_');
      selected[key] = perFilament ? [decoded[key][3]] : decoded[key];
    } else decoded[key] = selected[key] = unquote(value);
  }
  const pinned = JSON.parse(readFileSync('src/assets/print-estimate-profile.json','utf8'));
  const reference = { ...pinned, profile: {printer: raw.printer_settings_id, process: raw.print_settings_id, filament: decoded.filament_settings_id[3]}, machine: {...selected, name: raw.printer_settings_id}, process: {name:raw.print_settings_id}, filament: {name:decoded.filament_settings_id[3]} };
  function compile(profile) {
    const source = readFileSync('src/lib/print-estimate-engine.ts','utf8');
    const output = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const module = {exports:{}};
    new Function('require','module','exports',output)(id => id.includes('profile.json') ? {default:profile} : id === 'three-slicer-viewer/settings' ? settingsApi : {}, module,module.exports);
    return module.exports;
  }
  return {raw, decoded, selected, schema, pinned, reference, currentApi:compile(pinned), referenceApi:compile(reference)};
}
