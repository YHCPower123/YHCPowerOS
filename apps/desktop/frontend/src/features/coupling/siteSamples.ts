/** The pictures of the two sample projects as they lie on a website: /brand/sample-<first part of the id>-<name>. */
const samples: Readonly<Record<string, readonly string[]>> = {
  '50c36a00-5b7e-4185-a619-afab7afe5a9d': ['last-view.png', 'model.glb', 'render-01.jpg', 'topology.svg', 'wiring.svg'],
  'df6616d4-18bc-465f-b9a5-d22d6e7ee31b': ['last-view.png', 'model.glb', 'render-01.jpg', 'render-02.jpg', 'topology.svg', 'wiring.svg'],
};
export const siteSampleAssets = (projectId: string, directory: string): Record<string, string> =>
  Object.fromEntries((samples[projectId] ?? []).map(name => [directory + name, `/brand/sample-${projectId.slice(0, 8)}-${name}`]));
