export type ModuleValue = string | number | boolean | null | ModuleValue[] | { [key: string]: ModuleValue };
export interface ModuleField {
  key: string; label: string; type: 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'json';
  default?: ModuleValue; required?: boolean; min?: number; max?: number; step?: number;
  options?: Array<string | { value: string; label: string }>;
}
export interface ModuleContext {
  scene: string; usage: string; backend: string; values: Record<string, ModuleValue>;
  inputs: Record<string, string>; subjects: object[]; definitions: Record<string, unknown>; signal?: AbortSignal;
}
export interface ModuleParameters { seed?: number; steps?: number; cfg?: number; width?: number; height?: number }
export interface WorkflowValue { node: string; input: string; value: ModuleValue }
export interface ModuleContribution {
  positive?: string; negative?: string; rules?: string; parameters?: ModuleParameters; workflowValues?: WorkflowValue[];
}
export interface TemplateModuleDefinition {
  id: string; name: string; fields?: ModuleField[];
  resolve(context: ModuleContext): ModuleContribution | Promise<ModuleContribution>;
}
export interface ExtensionBlock { kind: 'extension'; title: string; moduleId: string; values: Record<string, ModuleValue>; usage?: string; enabled?: boolean; modes?: string[] }
export interface MaterializedModules {
  structure: object | undefined; parameters: ModuleParameters; workflowValues: WorkflowValue[];
  trace: Array<{ title: string; moduleId: string; parameters: ModuleParameters; workflowValues: WorkflowValue[] }>;
}
/** Register from a server-side plugin; dispose on plugin unload. The editor receives only the field schema. */
export function registerTemplateModule(definition: TemplateModuleDefinition): () => void;
export interface PromptPresetDefinition {
  /** Namespaced as plugin.name, so it never collides with built-in or saved presets. */
  id: string; name: string; source?: string; positive?: string; negative?: string;
  tagPositive?: string; naturalPositive?: string; mixedPositive?: string; structuredPositive?: string; structuredNegative?: string;
  /** Story planning instructions. Omit to inherit the daily setting or set '' to clear it. */
  plannerExtra?: string;
  styleId?: string;
  /** Template blocks, e.g. `{ kind: 'style', title, text, usage }` for style text only one usage needs. */
  structure?: { format: 'auto' | 'tags' | 'natural' | 'mixed' | 'structured'; blocks: object[] };
  /** Leave out the user's style library and manual additions. */
  independent?: boolean;
  status?: 'stable' | 'experimental';
}
/** Register a read-only style preset from a server-side plugin; dispose on plugin unload. Users can select it but not edit it. */
export function registerPromptPreset(definition: PromptPresetDefinition): () => void;
export function listRegisteredPromptPresets(): Array<PromptPresetDefinition & { source: string; registered: true }>;
export function listTemplateModules(): Array<Omit<TemplateModuleDefinition, 'resolve'>>;
export function normalizeModuleValues(value: unknown): Record<string, ModuleValue>;
export function materializeTemplateModules(structure: object | undefined, context?: Partial<ModuleContext>): MaterializedModules;
export function materializeTemplateModulesAsync(structure: object | undefined, context?: Partial<ModuleContext>): Promise<MaterializedModules>;
export function applyModuleWorkflowValues<T>(workflow: T, values?: WorkflowValue[]): T;
export function applyModuleParameters<T extends object>(params: T, parameters?: ModuleParameters): T & { seed?: number; steps?: number; cfg?: number; size?: string; moduleSize?: boolean };
