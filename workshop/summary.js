import {stageStatus} from './progress.js';
import {materialStatus} from '../ingredients/allocation.js';

function tally(items, target) {
  return items.reduce((sum, row) => sum + target(row), 0);
}

// All totals derive from the current work revision, including its exact allocation.
export function teachingSummary(work) {
  const steps = stageStatus(work);
  const materials = materialStatus(work);
  const completed = steps.filter(step => step.done);
  const available = steps.filter(step => step.allowed);
  const blocked = steps.filter(step => !step.done && !step.allowed);
  const required = tally(materials, row => row.grams);
  const issued = tally(materials, row => row.issued);
  // Outstanding amounts sum only positive shortfalls; a surplus on one food never offsets another.
  const outstanding = tally(materials, row => row.missing);
  return {
    totalSteps: steps.length,
    completedSteps: completed.length,
    minutes: tally(steps, step => step.minutes),
    elapsedMinutes: tally(completed, step => step.minutes),
    required,
    issued,
    outstanding,
    available: available.map(step => step.id),
    blocked: blocked.map(step => ({
      id: step.id,
      missing: step.missing.map(food => {
        const row = materials.find(item => item.food === food);
        return {name: row.name, grams: row.missing};
      }),
      prerequisite: step.waitingFor.map(id => steps.find(item => item.id === id).title),
    })),
  };
}
