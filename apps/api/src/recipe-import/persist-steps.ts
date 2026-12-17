import type { PoolClient, QueryResult } from 'pg';
import type { LocalEntity } from './catalogue.js';
import { normalizedName } from './matching.js';
import { ImportConflict, type ResolvedMappings } from './resolve-mappings.js';
import type {
  PortableEntry,
  PortableIngredient,
  PortableRecipeDocument,
  PortableRecipeReference,
  PortableStep,
  PortableStepReference,
} from './types.js';

type StepEntry = [
  ingredientId: string | null,
  aliasId: string | null,
  text: string | null,
  specialKind: string | null,
  unitId: string | null,
  amount: string | null,
  amountMax: string | null,
  amountText: string | null,
  isOptional: boolean,
  note: string | null,
];

interface StepContent {
  instruction: string;
  entries: StepEntry[];
}

interface ExistingStep extends StepContent {
  id: string;
  sort_order: number;
  step_key: string;
}

interface ImportedStep extends StepContent {
  key: string;
}

type OrderedStep = ExistingStep | ImportedStep;

function decimalValue(value: string | undefined): string | null {
  if (value === undefined) return null;
  const [whole, fraction = '']: string[] = value.split('.');
  const integer: string = whole!.replace(/^0+(?=\d)/, '');
  const decimals: string = fraction.replace(/0+$/, '');
  return decimals.length === 0 ? integer : `${integer}.${decimals}`;
}

function resolveStepEntries(
  step: PortableStep,
  ingredientNames: Map<string, string>,
  mappings: ResolvedMappings,
): StepEntry[] {
  return step.entries.map((entry: PortableEntry): StepEntry => {
    const ingredient: LocalEntity | undefined =
      entry.ingredientKey === undefined ? undefined : mappings.ingredients.get(entry.ingredientKey);
    const desiredName: string = entry.alias ?? ingredientNames.get(entry.ingredientKey ?? '') ?? '';
    const alias: { id: string; name: string } | undefined = ingredient?.aliases?.find(
      (candidate): boolean => normalizedName(candidate.name) === normalizedName(desiredName),
    );
    return [
      ingredient?.id ?? null,
      alias?.id ?? null,
      entry.text ?? null,
      entry.specialKind ?? null,
      entry.unitKey === undefined ? null : mappings.units.get(entry.unitKey)!.id,
      decimalValue(entry.amount),
      decimalValue(entry.amountMax),
      entry.amountText?.trim() ?? null,
      entry.isOptional ?? false,
      entry.note ?? null,
    ];
  });
}

function stepSignature(step: StepContent): string {
  return JSON.stringify([step.instruction, step.entries]);
}

async function existingSteps(client: PoolClient, revisionId: string): Promise<ExistingStep[]> {
  const result: QueryResult<ExistingStep> = await client.query<ExistingStep>(
    `SELECT step.id, step.step_key, step.sort_order, step.instruction,
       COALESCE(jsonb_agg(jsonb_build_array(
         usage.ingredient_id, usage.ingredient_alias_id, usage.text_override, usage.special_kind,
         usage.unit_id, trim_scale(usage.amount)::text, trim_scale(usage.amount_max)::text,
         usage.amount_text, usage.is_optional, usage.note
       ) ORDER BY usage.sort_order) FILTER (WHERE usage.id IS NOT NULL), '[]'::jsonb) AS entries
     FROM recipe_step AS step
     LEFT JOIN ingredient_usage AS usage ON usage.recipe_step_id = step.id
     WHERE step.recipe_revision_id = $1
     GROUP BY step.id
     ORDER BY step.sort_order`,
    [revisionId],
  );
  return result.rows;
}

function mergeStepOrder(
  existing: ExistingStep[],
  imported: (ImportedStep | PortableStepReference)[],
  stepIds: Map<string, string>,
): OrderedStep[] {
  const referencedPositions: Map<string, number> = new Map(
    existing.map((step: ExistingStep, index: number): [string, number] => [step.step_key, index]),
  );
  const reserved: Set<string> = new Set(
    imported.flatMap((step: ImportedStep | PortableStepReference): string[] =>
      'targetStep' in step ? [step.targetStep.stepKey.toLowerCase()] : [],
    ),
  );
  const available: Map<string, number[]> = new Map<string, number[]>();
  for (const [index, step] of existing.entries()) {
    if (reserved.has(step.step_key)) continue;
    const signature: string = stepSignature(step);
    const positions: number[] = available.get(signature) ?? [];
    positions.push(index);
    available.set(signature, positions);
  }

  const ordered: OrderedStep[] = [];
  let cursor: number = 0;
  for (const step of imported) {
    let match: number;
    if ('targetStep' in step) {
      const index: number | undefined = referencedPositions.get(
        step.targetStep.stepKey.toLowerCase(),
      );
      if (index === undefined) throw new ImportConflict('IMPORT_TARGET_STEP_MISSING');
      match = index;
    } else {
      const positions: number[] = available.get(stepSignature(step)) ?? [];
      if (positions.length === 0) {
        ordered.push(step);
        continue;
      }
      const position: number = positions.findIndex((index: number): boolean => index >= cursor);
      if (position === -1) throw new ImportConflict('IMPORT_STEP_ORDER_CONFLICT');
      match = positions[position]!;
      positions.splice(position, 1);
    }
    if (match < cursor) throw new ImportConflict('IMPORT_STEP_ORDER_CONFLICT');
    ordered.push(...existing.slice(cursor, match + 1));
    stepIds.set(step.key, existing[match]!.id);
    cursor = match + 1;
  }
  return ordered.concat(existing.slice(cursor));
}

export async function persistImportSteps(
  client: PoolClient,
  revisionId: string,
  document: PortableRecipeDocument,
  mappings: ResolvedMappings,
  reuseExisting: boolean,
): Promise<Map<string, string>> {
  const references: Map<string, PortableRecipeReference> = new Map(
    (document.recipeReferences ?? []).map(
      (reference: PortableRecipeReference): [string, PortableRecipeReference] => [
        reference.key,
        reference,
      ],
    ),
  );
  const ingredientNames: Map<string, string> = new Map(
    document.ingredients.map((ingredient: PortableIngredient): [string, string] => [
      ingredient.key,
      ingredient.name,
    ]),
  );
  const imported: (ImportedStep | PortableStepReference)[] = document.recipe.steps.map(
    (step: PortableStep | PortableStepReference): ImportedStep | PortableStepReference =>
      'targetStep' in step
        ? step
        : {
            key: step.key,
            instruction: step.instruction.replace(
              /\{recipe:([^}]+)\}/g,
              (_token: string, key: string): string => {
                const reference: PortableRecipeReference = references.get(key)!;
                return `${reference.title} (${reference.url})`;
              },
            ),
            entries: resolveStepEntries(step, ingredientNames, mappings),
          },
  );
  const stepIds: Map<string, string> = new Map<string, string>();
  const existing: ExistingStep[] = reuseExisting ? await existingSteps(client, revisionId) : [];
  const ordered: OrderedStep[] = mergeStepOrder(existing, imported, stepIds);
  const reorder: boolean = ordered.some(
    (step: OrderedStep, index: number): boolean => 'id' in step && step.sort_order !== index,
  );
  if (reorder) {
    // Move existing rows above the final range before assigning positions in that range.
    const offset: number = Math.max(ordered.length, existing.at(-1)!.sort_order + 1);
    await client.query(
      'UPDATE recipe_step SET sort_order = sort_order + $2 WHERE recipe_revision_id = $1',
      [revisionId, offset],
    );
  }
  for (const [order, step] of ordered.entries()) {
    if ('id' in step) {
      if (reorder)
        await client.query('UPDATE recipe_step SET sort_order = $2 WHERE id = $1', [
          step.id,
          order,
        ]);
      continue;
    }
    const inserted: QueryResult<{ id: string }> = await client.query<{ id: string }>(
      'INSERT INTO recipe_step (recipe_revision_id, step_key, sort_order, instruction) VALUES ($1, gen_random_uuid(), $2, $3) RETURNING id',
      [revisionId, order, step.instruction],
    );
    const stepId: string = inserted.rows[0]!.id;
    stepIds.set(step.key, stepId);
    for (const [entryOrder, entry] of step.entries.entries()) {
      await client.query(
        `INSERT INTO ingredient_usage (recipe_step_id, usage_key, ingredient_id, ingredient_alias_id, text_override, special_kind, unit_id, amount, amount_max, amount_text, is_optional, note, sort_order)
         VALUES ($1, gen_random_uuid(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [stepId, ...entry, entryOrder],
      );
    }
  }
  return stepIds;
}
