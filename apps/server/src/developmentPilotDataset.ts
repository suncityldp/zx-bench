import {runtimeResource} from '../../../scripts/runtime-resource.mjs';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import type {FastifyInstance} from 'fastify';

export const DEVELOPMENT_PILOT_DATASET_VERSION = 'development-original20-catalog-4profiles-20261027-v1';
const root = runtimeResource('data/evidence/development-pilot-dataset-20261027/v1');
const receiptPin = '991ea19f06cd91cb1d8fecf2f683556bab47e7fd9e098d995012202496f90dce';
const PREVIOUS_DEVELOPMENT_PILOT_DATASET_VERSION = 'development-original20-catalog-8profiles-20261028-v2';
export const CURRENT_DEVELOPMENT_PILOT_DATASET_VERSION = 'development-original20-catalog-9profiles-20261028-v3';
export const ADOPTED_SOURCE_DATASET_VERSION = 'next-adopted120-two-conditions-20261029-v1';
export const CURRENT_ADOPTED_SOURCE_DATASET_VERSION = 'next-adopted126-two-conditions-20261029-v1';
export const FULL_CATALOG_DATASET_VERSION = 'next-full-catalog-saved-evidence-20261029-v2';
export const CURRENT_SELECTED_SOURCE_DATASET_VERSION = 'next-current-selected120-evidence-current';
const selectedPublication = runtimeResource('data/evidence/current-selected-results-service-20261111/current-binding.json');
const selectedVersions:Record<string,{root:string;receiptPin:string}> = {
  'next-current-selected120-evidence-20261111-v1': {
    root:runtimeResource('data/evidence/current-selected-results-service-20261111/v1'),
    receiptPin:'6d7ee02d653344ddd146e1da0c3ebfd10c9de1db2e8353cf78bd445de8592472',
  },
  'next-current-selected120-evidence-20261112-v2': {
    root:runtimeResource('data/evidence/cohort-release-whole58-20261112/v1/product-integration/selected-results'),
    receiptPin:'ac3c99f64fc176de636b9702d4eee4c1bc3379cddd633a6f35fe6754c4e30e57',
  },
};
const adoptedRoot = runtimeResource('data/evidence/adopted120-dataset-20261029/v1');
const adoptedReceiptPin = '5152417e2a9cada15f72e94f56ff00387846d07f8db7451cb6e63e939cb3bca6';
const versions = {
  [DEVELOPMENT_PILOT_DATASET_VERSION]: {root, receiptPin, profiles: 4, cells: 80, measured: 24, excluded: 56, amended: 2},
  [PREVIOUS_DEVELOPMENT_PILOT_DATASET_VERSION]: {
    root: runtimeResource('data/evidence/development-pilot-dataset-20261028/v2'),
    receiptPin: 'e666b525eb0e8888b8ec7fc332ec55246bd30e211e9394b69ae999da85e3b8b0',
    profiles: 8, cells: 160, measured: 48, excluded: 112, amended: 4,
  },
  [CURRENT_DEVELOPMENT_PILOT_DATASET_VERSION]: {
    root: runtimeResource('data/evidence/development-pilot-dataset-20261028/v3'),
    receiptPin: '4d5ca6378c713d1df92eeb287f91fd50a698cd3f677025df6a314f5aaf21d3cf',
    profiles: 9, cells: 180, measured: 54, excluded: 126, amended: 4,
  },
} as const;
const formats = {
  zip: {name: 'development-pilot-dataset.zip', type: 'application/zip'},
  json: {name: 'dataset.json', type: 'application/json; charset=utf-8'},
  csv: {name: 'original20-catalog-80-cells.csv', type: 'text/csv; charset=utf-8'},
} as const;
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
function loadSelectedResultFile(name:string,version=CURRENT_SELECTED_SOURCE_DATASET_VERSION) {
  const selected=version===CURRENT_SELECTED_SOURCE_DATASET_VERSION
    ?JSON.parse(fs.readFileSync(selectedPublication,'utf8')) as {root:string;receiptPin:string}
    :selectedVersions[version];
  const receiptBytes=fs.readFileSync(selected.root+'/verification.numeric-v2.json');
  if(hash(receiptBytes)!==selected.receiptPin)throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
  const receipt=JSON.parse(receiptBytes.toString('utf8'));
  const file=selected.root+'/'+name;
  const evidence=receipt.outputs.find((r:{path:string})=>r.path===file);
  const bytes=fs.readFileSync(file);
  if(bytes.length!==evidence.bytes||hash(bytes)!==evidence.sha256)throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
  return {name,bytes,sha256:evidence.sha256};
}

export function loadDevelopmentPilotDataset(format: keyof typeof formats, version: string = DEVELOPMENT_PILOT_DATASET_VERSION) {
  if(version===CURRENT_SELECTED_SOURCE_DATASET_VERSION||Object.hasOwn(selectedVersions,version)) {
    const name=format==='zip'?'selected120-evidence-index-v2.zip':format==='csv'?'selected120-360-cells.csv':'dataset.json';
    return {...loadSelectedResultFile(name,version),type:formats[format].type};
  }
  if (version === CURRENT_ADOPTED_SOURCE_DATASET_VERSION) {
    const artifactRoot = runtimeResource('data/evidence/current126-dataset-delta-20261029/v1');
    const receiptBytes = fs.readFileSync(artifactRoot + '/verification.json');
    if (hash(receiptBytes) !== 'b7ad580aaadb804594a335b04369154f8631a38987cb52e966e05a98719349d9')
      throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    const receipt = JSON.parse(receiptBytes.toString('utf8'));
    const c = receipt.coverage;
    if (receipt.scope !== 'adopted126_current_source_versions' || receipt.newModelOrScorerCalls !== 0 ||
        receipt.productionChanged !== false || receipt.phase4Complete !== false ||
        c.selectedAdoptedSources !== 126 || c.profiles !== 2 || c.currentDisplayCells !== 252 ||
        c.measuredCurrentCells !== 222 || c.unmeasuredCurrentCells !== 30)
      throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    const name = format === 'zip' ? 'zxbench-next-current126-delta.zip'
      : format === 'csv' ? 'current126-252-cells.csv' : 'dataset.json';
    const file = artifactRoot + '/' + name;
    const evidence = receipt.outputs.find((r: {path: string}) => r.path.replaceAll('\\', '/') === file);
    if (!evidence) throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    const bytes = fs.readFileSync(file);
    if (bytes.length !== evidence.bytes || hash(bytes) !== evidence.sha256)
      throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    return {name, type: formats[format].type, bytes, sha256: evidence.sha256};
  }
  if (version === ADOPTED_SOURCE_DATASET_VERSION || version === FULL_CATALOG_DATASET_VERSION) {
    const fullCatalog = version === FULL_CATALOG_DATASET_VERSION;
    const artifactRoot = fullCatalog ? runtimeResource('data/evidence/full-catalog-dataset-20261029/v2') : adoptedRoot;
    const receiptPin = fullCatalog ? '1ba1f2185d1c34075384e17574e247d88cdc5c50ef1c932ba1be03712a2140b5' : adoptedReceiptPin;
    const receiptBytes = fs.readFileSync(artifactRoot + '/verification.json');
    if (hash(receiptBytes) !== receiptPin) throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    const receipt = JSON.parse(receiptBytes.toString('utf8'));
    const c = receipt.coverage;
    if (receipt.scope !== (fullCatalog ? 'full_catalog_and_partitioned_saved_evidence' : 'adopted120_current_source_versions') || receipt.newModelOrScorerCalls !== 0 ||
        receipt.phase3Complete !== true || receipt.phase4Complete !== false ||
        c.selectedAdoptedSources !== 120 || c.profiles !== 2 || c.currentDisplayCells !== 240 ||
        c.measuredCurrentCells !== 210 || c.unmeasuredCurrentCells !== 30 ||
        c.priorPublishedVersionCells !== 18 || c.catalogDisplayIsFormalMeasurementDenominator !== false)
      throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    if (fullCatalog && (c.currentCatalogExecutionInstances !== 920 || c.frozenHistoricalSourceQuestions !== 803 ||
        c.historicalConfigurations !== 19 || c.historicalSourceScoreRows !== 15257 || c.historicalSourceScoresAreStrictCompletion !== false))
      throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    const selected = format === 'csv' ? {...formats.csv, name: fullCatalog ? 'all-scopes-saved-evidence.csv' : 'adopted120-current-240-cells.csv'} : formats[format];
    const file = artifactRoot + '/' + selected.name;
    const evidence = receipt.outputs.find((r: {path: string}) => r.path.replaceAll('\\', '/') === file);
    if (!evidence) throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    const bytes = fs.readFileSync(file);
    if (bytes.length !== evidence.bytes || hash(bytes) !== evidence.sha256)
      throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
    return {...selected, bytes, sha256: evidence.sha256};
  }
  if (!Object.hasOwn(versions, version)) throw Error('DEVELOPMENT_DATASET_VERSION_NOT_FOUND');
  const selectedVersion = versions[version as keyof typeof versions];
  const {root, receiptPin} = selectedVersion;
  const receiptBytes = fs.readFileSync(root + '/verification.json');
  if (hash(receiptBytes) !== receiptPin) throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
  const receipt = JSON.parse(receiptBytes.toString('utf8'));
  const c = receipt.coverage;
  if (receipt.formalPhase2Complete !== false || receipt.formalDifficultyQualified !== false ||
      receipt.newModelOrScorerCalls !== 0 || c.original20CatalogSources !== 20 ||
      c.selectedDevelopmentProfiles !== selectedVersion.profiles || c.catalogDisplayCells !== selectedVersion.cells ||
      c.measuredOriginalCells !== selectedVersion.measured || c.unmeasuredDisplayCells !== selectedVersion.excluded ||
      c.amendedExplicitPilotCellsSeparate !== selectedVersion.amended || c.catalogDisplayIsFormalMeasurementDenominator !== false)
    throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
  const selected = format === 'csv' && version === CURRENT_DEVELOPMENT_PILOT_DATASET_VERSION
    ? {...formats.csv, name: 'original20-catalog-180-cells.csv'}
    : format === 'csv' && version === PREVIOUS_DEVELOPMENT_PILOT_DATASET_VERSION
      ? {...formats.csv, name: 'original20-catalog-160-cells.csv'} : formats[format];
  const file = root + '/' + selected.name;
  const evidence = receipt.outputs.find((r: {path: string}) => r.path.replaceAll('\\', '/') === file);
  if (!evidence) throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
  const bytes = fs.readFileSync(file);
  if (bytes.length !== evidence.bytes || hash(bytes) !== evidence.sha256)
    throw Error('DEVELOPMENT_DATASET_BINDING_CHANGED');
  return {...selected, bytes, sha256: evidence.sha256};
}

/** Frozen development artifact only. No database, provider, run scheduling or path input. */
export function registerDevelopmentPilotDatasetRoutes(app: FastifyInstance) {
  const views={cloud:'cloud-discrimination-readout.numeric-v2.json',bounds:'bounds.json'} as const;
  app.get<{Params:{view:string}}>('/api/development-pilot-datasets/current/views/:view',async(request,reply)=>{
    if(!Object.hasOwn(views,request.params.view))return reply.code(404).send({error:'DEVELOPMENT_DATASET_VIEW_NOT_FOUND'});
    try {
      const file=loadSelectedResultFile(views[request.params.view as keyof typeof views]);
      return reply.type('application/json; charset=utf-8').header('Cache-Control','no-store')
        .header('X-Content-SHA256',file.sha256).send(file.bytes);
    }catch{return reply.code(409).send({error:'DEVELOPMENT_DATASET_BINDING_REVOKED'});}
  });
  app.get<{Params: {version: string}; Querystring: {format?: string}}>(
    '/api/development-pilot-datasets/:version/export', async (request, reply) => {
      if (!Object.hasOwn(versions, request.params.version) && request.params.version !== ADOPTED_SOURCE_DATASET_VERSION &&
          request.params.version !== FULL_CATALOG_DATASET_VERSION && request.params.version !== CURRENT_ADOPTED_SOURCE_DATASET_VERSION &&
          request.params.version !== CURRENT_SELECTED_SOURCE_DATASET_VERSION && !Object.hasOwn(selectedVersions,request.params.version))
        return reply.code(404).send({error: 'DEVELOPMENT_DATASET_VERSION_NOT_FOUND'});
      const format = request.query.format ?? 'zip';
      if (!Object.hasOwn(formats, format))
        return reply.code(400).send({error: 'DEVELOPMENT_DATASET_FORMAT_UNSUPPORTED'});
      try {
        const file = loadDevelopmentPilotDataset(format as keyof typeof formats, request.params.version);
        return reply.type(file.type).header('Content-Disposition', `attachment; filename="${file.name}"`)
          .header('Cache-Control', 'no-store').header('X-Content-SHA256', file.sha256).send(file.bytes);
      } catch {
        return reply.code(409).send({error: 'DEVELOPMENT_DATASET_BINDING_REVOKED'});
      }
    });
}
