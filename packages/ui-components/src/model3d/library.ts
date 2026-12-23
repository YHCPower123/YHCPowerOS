/** The product model library: what ships with the applications plus what the admin published. */
export interface LibraryModel {
  id: string; name: string; group: string; file: string; bytes: number;
  /** Width, height, depth in metres; the lowest point. */
  size: readonly number[]; floor: number; body?: readonly number[];
  ports?: readonly string[]; interior?: string;
  /** Which drawing in topologies.json shows what is connected inside; the cores of a cable. */
  topology?: string; section?: { cores: readonly number[]; armoured?: boolean };
  products: readonly string[];
  /** Files of a published model come from the server, not from the application. */
  thumb?: string; hidden?: boolean;
  /** Buildings, plants, roads and so on: no product, any size. */
  common?: boolean;
}
export interface ModelChange {
  id: string; name?: string | null; group?: string | null; products?: string[] | null; hidden?: boolean;
  file?: string | null; thumb?: string | null; bytes?: number | null; size?: number[] | null; floor?: number | null;
}
export interface OwnModel { id: string; name: string; products: string[]; file: string; bytes: number; size: number[]; floor: number; thumb: string; updatedAt: string }

export const modelGroups = ['光伏组件', '逆变器', '储能', '风电', '充电', '柴油发电', '变配电', '电缆', '桥架', '辅材与施工', '建筑', '植物', '道路场地', '车辆', '场地配套', '其他'] as const;
export const sizeText = (size: readonly number[]) => size.map(value => value >= 10 ? value.toFixed(1) : value.toFixed(2)).join(' × ') + ' 米';
export const bytesText = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** A published change wins over the shipped model; a product belongs to the model that was chosen for it last. */
export function mergeLibrary(shipped: readonly LibraryModel[], changes: readonly ModelChange[]): LibraryModel[] {
  const byId = new Map(shipped.map(model => [model.id, model]));
  const taken = new Set(changes.flatMap(change => change.hidden ? [] : change.products ?? []));
  const merged = new Map<string, LibraryModel>();
  for (const model of shipped) merged.set(model.id, model.products.some(id => taken.has(id)) ? { ...model, products: model.products.filter(id => !taken.has(id)) } : model);
  for (const change of changes) {
    const base = byId.get(change.id), current = merged.get(change.id);
    if (!base && !change.file) continue;
    const next: LibraryModel = { ...(current ?? { id: change.id, name: '', group: '其他', file: '', bytes: 0, size: [1, 1, 1], floor: 0, products: [] }) };
    if (change.name) next.name = change.name;
    if (change.group) next.group = change.group;
    if (change.products) next.products = change.products;
    if (change.hidden) next.hidden = true;
    if (change.file) {
      // Everything measured on the old file goes with it.
      delete next.body; delete next.ports; delete next.interior;
      Object.assign(next, { file: change.file, thumb: change.thumb, bytes: change.bytes, size: change.size, floor: change.floor });
    }
    merged.set(change.id, next);
  }
  return [...merged.values()];
}
