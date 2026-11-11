/* global OneSlicerEngine */
// Classic worker: the pinned Emscripten script also serves as its pthread entrypoint.
(function (scope) {
  'use strict';
  const encode = (value) => new TextEncoder().encode(JSON.stringify(value));
  const metadata = new Set(['type', 'name', 'from', 'instantiation', 'inherits', 'version', 'compatible_printers', 'compatible_printers_condition', 'compatible_prints', 'compatible_prints_condition', 'id', 'setting_id']);
  function nativeProfile(profile) {
    const result = {};
    for (const [key, value] of Object.entries(profile)) {
      if (metadata.has(key)) continue;
      // Let the native bridge serialize typed vectors with the correct delimiter.
      result[key] = value;
    }
    return result;
  }
  // Orca filament-vector keys (including cooling/pressure keys without a filament_ prefix).
  // Never infer a tool vector merely from commas: machine limits contain normal/stealth pairs.
  const filamentVectors = new Set(`activate_air_filtration activate_air_filtration_during_print activate_air_filtration_on_completion activate_chamber_temp_control adaptive_pressure_advance adaptive_pressure_advance_bridges adaptive_pressure_advance_model adaptive_pressure_advance_overhangs additional_cooling_fan_speed additional_fan_full_speed_layer chamber_minimal_temperature chamber_temperature chamber_temperatures close_additional_fan_first_x_layers close_fan_the_first_x_layers complete_print_exhaust_fan_speed cool_plate_temp cool_plate_temp_initial_layer dont_slow_down_outer_wall during_print_exhaust_fan_speed enable_overhang_bridge_fan enable_pressure_advance eng_plate_temp eng_plate_temp_initial_layer fan_cooling_layer_time fan_max_speed fan_min_speed first_x_layer_fan_speed full_fan_speed_layer hot_plate_temp hot_plate_temp_initial_layer idle_temperature internal_bridge_fan_speed ironing_fan_speed long_retractions_when_ec nozzle_temperature nozzle_temperature_initial_layer nozzle_temperature_range_high nozzle_temperature_range_low overhang_fan_speed overhang_fan_threshold pellet_flow_coefficient pressure_advance reduce_fan_stop_start_freq required_nozzle_HRC retraction_distances_when_ec slow_down_for_layer_cooling slow_down_layer_time slow_down_min_speed supertack_plate_temp supertack_plate_temp_initial_layer support_material_interface_fan_speed temperature_vitrification textured_cool_plate_temp textured_cool_plate_temp_initial_layer textured_plate_temp textured_plate_temp_initial_layer volumetric_speed_coefficients filament_adaptive_volumetric_speed filament_adhesiveness_category filament_change_length filament_colour filament_colour_type filament_cooling_before_tower filament_cooling_final_speed filament_cooling_initial_speed filament_cooling_moves filament_cost filament_density filament_deretraction_speed filament_diameter filament_end_gcode filament_extruder_variant filament_flow_ratio filament_flush_temp filament_flush_volumetric_speed filament_ids filament_is_support filament_loading_speed filament_loading_speed_start filament_max_volumetric_speed filament_minimal_purge_on_wipe_tower filament_multi_colour filament_multitool_ramming filament_multitool_ramming_flow filament_multitool_ramming_volume filament_notes filament_printable filament_ramming_parameters filament_retract_before_wipe filament_retract_restart_extra filament_retract_when_changing_layer filament_retraction_length filament_retraction_minimum_travel filament_retraction_speed filament_self_index filament_settings_id filament_shrink filament_shrinkage_compensation_z filament_soluble filament_stamping_distance filament_stamping_loading_speed filament_start_gcode filament_toolchange_delay filament_tower_interface_pre_extrusion_dist filament_tower_interface_pre_extrusion_length filament_tower_interface_print_temp filament_tower_interface_purge_volume filament_tower_ironing_area filament_type filament_unloading_speed filament_unloading_speed_start filament_vendor filament_wipe filament_wipe_distance filament_z_hop filament_z_hop_types`.split(/\s+/));
  function splitVector(value) {
    const values = [];
    let quoted = false;
    let escaped = false;
    let start = 0;
    for (let i = 0; i < value.length; i++) {
      const char = value[i];
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === '"') quoted = !quoted;
      if (!quoted && (char === ',' || char === ';')) { values.push(value.slice(start, i).trim()); start = i + 1; }
    }
    if (quoted) throw new Error('Malformed quoted reference filament vector');
    values.push(value.slice(start).trim());
    return values;
  }
  function referenceConfig(text) {
    const block = text.match(/;\s*CONFIG_BLOCK_START\s*\r?\n([\s\S]*?);\s*CONFIG_BLOCK_END/);
    if (!block) throw new Error('Reference G-code has no Orca CONFIG_BLOCK_START/END block');
    const config = {};
    for (const line of block[1].split(/\r?\n/)) {
      const match = line.match(/^;\s*([a-z][a-z0-9_]*)\s*=\s*(.*)$/i);
      if (match && !metadata.has(match[1])) config[match[1]] = match[2];
    }
    // Tool selection is read as data only; no G-code command is executed.
    const tool = text.match(/^T(\d+)\s*(?:;.*)?$/m);
    const index = tool ? Number(tool[1]) : 0;
    for (const [key, value] of Object.entries(config)) {
      if (!filamentVectors.has(key)) continue;
      const values = splitVector(value);
      // Single-slot settings are shared; multi-slot vectors must contain the active tool.
      if (values.length > 1 && index >= values.length) throw new Error(`Reference ${key} has no active T${index} slot`);
      config[key] = values[values.length === 1 ? 0 : index];
    }
    return config;
  }
  const MAX_INPUT_BYTES = 60 * 1024 * 1024;
  const MAX_MESH_BYTES = 256 * 1024 * 1024;
  const MAX_TRIANGLES = 1_500_000;
  function bedBounds(machine) {
    const area = machine.printable_area;
    const points = (Array.isArray(area) ? area : String(area).split(',')).map(p => String(p).split('x').map(Number));
    const height = Number(machine.printable_height);
    if (points.length !== 4 || points.some(p => p.length !== 2 || p.some(n => !Number.isFinite(n))) || !(height > 0)) throw new Error('Invalid rectangular printable area/height');
    const min = [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])), 0];
    const max = [Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1])), height];
    if (max[0] <= min[0] || max[1] <= min[1] || new Set(points.map(p => p.join('x'))).size !== 4 || points.some(p => ![min[0], max[0]].includes(p[0]) || ![min[1], max[1]].includes(p[1]))) throw new Error('Only rectangular printable areas are supported');
    return { min, max };
  }
  function stlPlacement(bytes, bed = { min: [0,0,0], max: [256,256,256] }) {
    if (!bytes.byteLength || bytes.byteLength > MAX_MESH_BYTES) throw new Error('STL geometry exceeds 256 MiB limit or is empty');
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    let triangles = 0;
    const vertex = (xyz) => xyz.forEach((n, axis) => {
      if (!Number.isFinite(n) || Math.abs(n) > 10_000_000) throw new Error('STL contains non-finite or excessive coordinates');
      min[axis] = Math.min(min[axis], n); max[axis] = Math.max(max[axis], n);
    });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = bytes.byteLength >= 84 ? view.getUint32(80, true) : 0;
    if (bytes.byteLength >= 84 && 84 + count * 50 === bytes.byteLength) {
      if (!count || count > MAX_TRIANGLES) throw new Error('STL triangle count must be 1–1500000');
      triangles = count;
      for (let i = 0; i < count; i++) for (let j = 0; j < 3; j++) {
        const offset = 84 + i * 50 + 12 + j * 12;
        vertex([view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)]);
      }
    } else {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      const header = /^\s*solid[^\r\n]*(?:\r?\n)/.exec(text);
      if (!header) throw new Error('Invalid binary STL triangle count/length or ASCII STL header');
      const number = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?)';
      const xyz = number + '\\s+' + number + '\\s+' + number;
      const facet = new RegExp('\\s*facet\\s+normal\\s+' + xyz + '\\s+outer\\s+loop\\s+vertex\\s+' + xyz + '\\s+vertex\\s+' + xyz + '\\s+vertex\\s+' + xyz + '\\s+endloop\\s+endfacet', 'y');
      let offset = header[0].length;
      while (true) {
        facet.lastIndex = offset;
        const match = facet.exec(text);
        if (!match) break;
        if (++triangles > MAX_TRIANGLES) throw new Error('STL exceeds 1500000 triangles');
        for (let j = 4; j <= 10; j += 3) vertex(match.slice(j, j + 3).map(Number));
        offset = facet.lastIndex;
      }
      if (!triangles || !/^\s*endsolid[^\r\n]*\s*$/.test(text.slice(offset))) throw new Error('Malformed ASCII STL facets or triangle count');
    }
    const size = max.map((n, i) => n - min[i]);
    const dimensions = bed.max.map((n, i) => n - bed.min[i]);
    if (size.some((n, i) => n <= 0 || n > dimensions[i])) throw new Error(`Geometry must have positive XYZ dimensions and fit within ${dimensions.join(' × ')} mm; no automatic scaling`);
    const translation = [(bed.min[0] + bed.max[0] - min[0] - max[0]) / 2, (bed.min[1] + bed.max[1] - min[1] - max[1]) / 2, -min[2]];
    return { min, max, size, triangles, matrix: [1,0,0,translation[0],0,1,0,translation[1],0,0,1,translation[2],0,0,0,1] };
  }
  // Preflight ordinary ZIP central-directory sizes before native 3MF decompression.
  // ZIP64/multi-disk archives are deliberately outside this bounded experiment.
  function validate3mfArchive(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === bytes.length) { end = i; break; }
    }
    if (end < 0) throw new Error('Invalid 3MF ZIP directory');
    const count = view.getUint16(end + 10, true);
    const directorySize = view.getUint32(end + 12, true);
    let offset = view.getUint32(end + 16, true);
    if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || view.getUint16(end + 8, true) !== count || !count || count > 4096 || offset + directorySize !== end) throw new Error('3MF ZIP64, multi-disk or excessive entries are unsupported');
    let expanded = 0;
    for (let i = 0; i < count; i++) {
      if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw new Error('Malformed 3MF ZIP entry');
      expanded += view.getUint32(offset + 24, true);
      if (expanded > MAX_MESH_BYTES) throw new Error('3MF declared expanded content exceeds 256 MiB limit');
      if (view.getUint16(offset + 8, true) & 1) throw new Error('Encrypted 3MF is unsupported');
      offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    }
    if (offset !== end) throw new Error('Malformed 3MF ZIP directory length');
  }
  function supportConfig(support) {
    if (!['off', 'normal', 'tree'].includes(support)) throw new Error('Invalid support mode');
    return { enable_support: support === 'off' ? '0' : '1', support_type: support === 'tree' ? 'tree(auto)' : 'normal(auto)', support_style: 'default' };
  }
  function printConfig(options, nozzle) {
    if (options === undefined) return {};
    const o = options;
    const bounded = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
    if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).length !== 7 || !['off', 'normal', 'tree'].includes(o.supportMode) || typeof o.supportOnBuildPlateOnly !== 'boolean' || !bounded(o.brimWidth, 0, 20) || !['default', 'grid', 'gyroid', 'rectilinear'].includes(o.infillPattern) || !(o.layerHeight === null || bounded(o.layerHeight, 0.04, Math.min(0.64, nozzle * 0.8))) || !(o.infillPercent === null || bounded(o.infillPercent, 0, 100)) || !(o.wallLoops === null || bounded(o.wallLoops, 1, 10) && Number.isInteger(o.wallLoops))) throw new Error('Invalid print options for selected nozzle');
    return {
      ...(o.layerHeight === null ? {} : { layer_height: String(o.layerHeight) }),
      ...(o.infillPercent === null ? {} : { sparse_infill_density: `${o.infillPercent}%` }),
      ...(o.infillPercent === 100 ? { sparse_infill_pattern: 'rectilinear' } : o.infillPattern === 'default' ? {} : { sparse_infill_pattern: o.infillPattern }),
      ...(o.wallLoops === null ? {} : { wall_loops: String(o.wallLoops) }),
      support_on_build_plate_only: o.supportOnBuildPlateOnly ? '1' : '0',
      brim_type: o.brimWidth > 0 ? 'outer_only' : 'no_brim', brim_width: String(o.brimWidth),
    };
  }
  function statistics(text) {
    const time = text.match(/;\s*estimated printing time \(normal mode\)\s*=\s*([^\r\n]+)/i) ?? text.match(/;\s*total estimated time:\s*([^\r\n]+)/i);
    let estimatedSeconds = 0;
    if (time) for (const match of time[1].matchAll(/([\d.]+)\s*([dhms])/g)) estimatedSeconds += Number(match[1]) * ({ d: 86400, h: 3600, m: 60, s: 1 })[match[2]];
    const weight = text.match(/;\s*(?:total )?filament used \[g\]\s*=\s*([\d.,; ]+)/i);
    const grams = weight ? weight[1].split(/[,;]/).reduce((sum, n) => sum + Number(n.trim()), 0) : NaN;
    const layer = text.match(/;\s*total layer number\s*[:=]\s*(\d+)/i);
    const layers = layer ? Number(layer[1]) : (text.match(/^;\s*(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/gm) || []).length;
    if (!(estimatedSeconds > 0) || !Number.isFinite(grams) || grams < 0 || !(layers > 0)) throw new Error(`Native G-code is missing valid time, weight or layer statistics (seconds=${estimatedSeconds}, grams=${grams}, layers=${layers})`);
    return { estimatedSeconds, grams, layers };
  }
  function requireFeature(engine, id) {
    const feature = engine.capabilities.features?.[id];
    if (feature !== 'supported') throw new Error(`OrcaWasm does not support required feature ${id}`);
  }
  function selectBedType(machine, filament) {
    const beds = [
      ['Textured PEI Plate', 'textured_plate_temp'],
      ['High Temp Plate', 'hot_plate_temp'],
      ['Cool Plate', 'cool_plate_temp'],
      ['Engineering Plate', 'eng_plate_temp'],
    ];
    const first = value => Array.isArray(value) ? value[0] : value;
    const enabled = key => [key, `${key}_initial_layer`].every(field => {
      const value = Number(first(filament[field]));
      return Number.isFinite(value) && value > 0;
    });
    const preferred = first(machine.default_bed_type);
    const selected = beds.find(([name, key]) => name === preferred && enabled(key))
      ?? beds.find(([name, key]) => name === 'Textured PEI Plate' && enabled(key))
      ?? beds.find(([, key]) => enabled(key));
    if (!selected) throw new Error('No supported bed type has enabled filament temperatures for initial and subsequent layers');
    return selected[0];
  }
  async function run(data) {
    const started = performance.now();
    const stage = (value) => scope.postMessage({ type: 'stage', stage: value });
    if (!data.file.size || data.file.size > MAX_INPUT_BYTES || !/\.(stl|3mf)$/i.test(data.file.name)) throw new Error('Model must be STL/3MF, nonempty and at most 60 MiB');
    if (data.referenceText !== undefined && new TextEncoder().encode(data.referenceText).byteLength > 128 * 1024 * 1024) throw new Error('Reference G-code exceeds 128 MiB');
    stage('loading');
    const script = new URL('assets/slicer-mt.js', scope.location.href).href;
    try { scope.importScripts(script); }
    catch (error) { throw new Error(`Cannot load OrcaWasm assets. Run node scripts/prepare-orcawasm.mjs. ${error.message}`); }
    const engine = await OneSlicerEngine.createEngine({ runtime: {
      locateFile: (name) => new URL(name, script).href,
      mainScriptUrlOrBlob: script,
      print: () => {}, printErr: () => {},
    } });
    let session;
    try {
      if (engine.capabilities.api.version !== '0.7.0') throw new Error('Unexpected one-slicer API version');
      for (const id of ['core.session', 'core.configuration', 'project.manifest', 'project.slice', 'project.slice.assets', 'runtime.progress', 'runtime.capabilities', 'runtime.errors']) requireFeature(engine, id);
      requireFeature(engine, 'config.profileApply');
      session = await engine.createSession();
      await session.init(encode({}));
      stage('configuring');
      for (const part of ['machine', 'process', 'filament']) await session.applyProfile('orca.native-json', encode(nativeProfile(data.profile[part])));
      const reference = data.referenceText !== undefined ? referenceConfig(data.referenceText) : {};
      if (data.referenceText !== undefined) await session.applyProfile('orca.native-json', encode(reference));
      const bedType = selectBedType(data.profile.machine, { ...data.profile.filament, ...reference });
      const printOverrides = printConfig(data.printOptions, Number(data.profile.machine.nozzle_diameter?.[0]));
      await session.applyProfile('orca.native-json', encode({ ...printOverrides, curr_bed_type: bedType, use_relative_e_distances: '1', ...supportConfig(data.support), ironing_type: data.ironing === true ? 'top' : 'no ironing' }));
      const runtimeWarnings = [];
      if (data.support === 'tree' && Number(data.profile.machine.nozzle_diameter?.[0]) >= 0.8) {
        // Native organic-tree validation requires tips at least as wide as support extrusion.
        const width = Number(data.profile.process.support_line_width) || Number(data.profile.machine.nozzle_diameter[0]);
        const tip = Math.max(Number(data.profile.process.tree_support_tip_diameter) || 0.8, width);
        await session.applyProfile('orca.native-json', encode({ tree_support_tip_diameter: String(tip) }));
        runtimeWarnings.push(`Tree support tip diameter constrained to ${tip} mm for the selected nozzle.`);
      }
      let mesh = new Uint8Array(await data.file.arrayBuffer());
      const bed = bedBounds(data.profile.machine);
      const warnings = [`Experimental estimate; ${bedType} and relative extrusion selected. Not printer-ready G-code.`, ...runtimeWarnings];
      if (/\.3mf$/i.test(data.file.name)) {
        stage('converting');
        requireFeature(engine, 'format.threeMfToStl');
        validate3mfArchive(mesh);
        mesh = await engine.threeMfToStl(mesh);
        warnings.push('3MF geometry-only conversion merges imported objects into one mesh/plate; native project plate selection, profiles, painting and modifiers are not preserved. Multi-plate layouts may be rejected by the selected build bounds.');
      }
      stage('validating');
      const placement = stlPlacement(mesh, bed);
      warnings.push(`Geometry is recentered to bed XY (${(bed.min[0] + bed.max[0]) / 2},${(bed.min[1] + bed.max[1]) / 2}) and grounded at minZ; original placement is not preserved.`);
      await session.setObjects(mesh, { schemaVersion: '0.7.0', plates: [{ id: 'plate-0', label: 'Plate 1', index: 0 }], meshes: [{ id: 'mesh-0', format: 'stl', dataRange: { offset: 0, length: mesh.byteLength } }], objects: [{ id: 'object-0', meshId: 'mesh-0', extruderId: 0 }], instances: [{ id: 'instance-0', objectId: 'object-0', plateId: 'plate-0', transform: { matrix: placement.matrix } }], modifierVolumes: [] });
      stage('slicing');
      const result = await session.slice({ schemaVersion: '0.7.0', plateSelection: 'selected', plateIds: ['plate-0'], includeGcode: true, includeStatistics: true }, { onProgress: (progress) => scope.postMessage({ type: 'progress', ...progress }) });
      const asset = result.plateResults?.[0]?.assets.find((entry) => entry.kind === 'gcode');
      if (!asset) throw new Error('Native slice returned no G-code asset');
      const output = statistics(new TextDecoder().decode(await session.getAsset(asset.id)));
      return { ...output, profileNames: data.profile.profile, configuration: { nozzle: Number(data.profile.machine.nozzle_diameter?.[0]), layerHeight: Number(printOverrides.layer_height ?? data.profile.process.layer_height), bed, bedType }, elapsedMs: performance.now() - started, profile: data.referenceText !== undefined ? 'Reference G-code config + CC2/PETG defaults' : Object.values(data.profile.profile).join(' / '), warnings, support: data.support, ironing: data.ironing === true, engineVersion: data.engineVersion };
    } finally { if (session) await session.dispose(); await engine.dispose(); }
  }
  // Expose pure helpers only to the Node VM test harness, never import a second engine.
  if (!scope.importScripts) { scope.orcaTest = { nativeProfile, referenceConfig, statistics, stlPlacement, bedBounds, validate3mfArchive, supportConfig, selectBedType, printConfig }; return; }
  scope.onmessage = async ({ data }) => {
    try { scope.postMessage({ type: 'result', result: await run(data) }); }
    catch (error) { scope.postMessage({ type: 'error', message: error.message || String(error) }); }
  };
})(globalThis);
