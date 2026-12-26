/** The 3D scenes that come with the applications: the name each has until the admin changes it, and where it opens. */
export const shippedScenes = [
  { id: 'typical-house', name: '户用屋顶光伏', page: 'house' },
  { id: 'typical-house-storage', name: '户用光储', page: 'house-storage' },
  { id: 'commercial-lv', name: '工商业屋顶光伏', page: 'roof' },
  { id: 'storage-ci-cabinet', name: '工商业储能', page: 'ci-storage' },
  { id: 'charge-depot', name: '光储充电站', page: 'charge' },
  { id: 'pv-assets', name: '集中式光伏电站', page: 'field' },
  { id: 'storage-flow', name: '集中式储能电站', page: 'big-storage' },
  { id: 'wind-farm', name: '风电场', page: 'wind' },
  { id: 'microgrid-grid-pv-storage-ev', name: '光储充微电网', page: 'grid-solar' },
  { id: 'microgrid-grid-wind-pv-storage', name: '风光储微电网', page: 'grid-wind' },
  { id: 'typical-island', name: '离网微电网（海岛）', page: 'island' },
  { id: 'microgrid-grid-wind-pv-storage-ev', name: '智能微电网', page: 'smart' },
  { id: 'ci-cabinet-interior', name: '储能柜内部', page: 'cabinet' },
  { id: 'ev-vehicle-dc', name: '充电桩和汽车', page: 'charging' },
  { id: 'wind-exterior', name: '风机结构', page: 'turbine' },
  { id: 'pv-grid-guide', name: '光伏怎么并网', page: 'connect' },
] as const;
export interface SceneChange { id: string; name: string; hidden: boolean }
export interface Scene { id: string; name: string }
const pages = new Map<string, string>(shippedScenes.map(scene => [scene.id, scene.page]));
export const scenePage = (id: string) => `/visual-v62/typical-scenes.html?scene=${pages.get(id)}`;
export const scenePicture = (id: string) => `/visual-v62/previews/${id}.webp`;
/** What users see: the names and the order that the admin published. */
export const shownScenes = (published?: readonly SceneChange[]): Scene[] =>
  published ? published.filter(scene => !scene.hidden && pages.has(scene.id)).map(({ id, name }) => ({ id, name })) : shippedScenes.map(({ id, name }) => ({ id, name }));
