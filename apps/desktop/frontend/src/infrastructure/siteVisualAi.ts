import {invokeDesktopCommand} from './desktopBridge';

export type SiteVisualAiQuote = {ruleRevision: number; recognizeMaxPoints: number; renderMaxPoints: number};
export type SiteVisualAiConsent = {requestId: string; ruleRevision: number};
export type SiteVisualSceneDevice = {
  kind: 'inverter' | 'bus' | 'pcs' | 'storage' | 'charger' | 'pcc' | 'grid';
  x: number;
  y: number;
};
export type SiteVisualViewContext = {
  view: 'angle' | 'top' | 'left' | 'right';
  background: 'ground' | 'sky' | 'split';
  horizonY?: number;
};
export type SiteVisualSceneFacts = {
  calibrated: boolean;
  buildings: Array<{widthM: number; depthM: number; eaveM: number; roof: 'flat' | 'shed' | 'gable'; roofPitchDeg?: number}>;
  arrays: Array<{panelCount: number; widthM: number; depthM: number; tiltDeg: number; clearanceM: number;
    rack: 'low-profile' | 'tilt' | 'raised-flat' | 'raised-tilt'; onRoof: boolean; rows?: number; columns?: number;
    azimuthDeg?: number; roofAspectDeg?: number; buildingNumber?: number}>;
};
export type SiteVisualFraming<Image> = {
  standardView: Image;
  regions: Image;
  photo?: Image;
  sceneFacts?: SiteVisualSceneFacts;
};
export type SiteVisualAiStatus = {
  recognizeDestination: string | null;
  renderDestination: string | null;
  renderSceneDevices?: boolean;
  renderViewContext?: boolean;
  renderGeometryReferences?: boolean;
  renderSceneFacts?: boolean;
  billing?: SiteVisualAiQuote;
};
export type SiteVisualRecognition =
  | {status: 'candidate'; sceneVision: unknown}
  | {status: 'no_detection'; unknowns: string[]};

export type SiteVisualAiTransport = {
  status(): Promise<SiteVisualAiStatus>;
  recognize(body: {view: 'top'; image: string; billing?: SiteVisualAiConsent}): Promise<SiteVisualRecognition & {deductedPoints?: number}>;
  render(body: {image: string; billing?: SiteVisualAiConsent; sceneDevices?: SiteVisualSceneDevice[];
    viewContext?: SiteVisualViewContext; framing?: SiteVisualFraming<string>}): Promise<{image: string; deductedPoints?: number}>;
};

type VisualCommand = (command: string, args: Record<string, unknown>) => Promise<unknown>;

export function createSiteVisualAiTransport(
  accountEpoch: number,
  invoke: VisualCommand = invokeDesktopCommand,
): SiteVisualAiTransport {
  const request = (operation: string, fields?: Record<string, unknown>) => invoke('request_desktop_site_visual_ai', {
    accountEpoch, operation, ...fields,
  });
  return {
    status: () => request('site-visual-status') as Promise<SiteVisualAiStatus>,
    recognize: ({image, billing}) => request('site-recognize', {image, ...(billing && {billing})}) as ReturnType<SiteVisualAiTransport['recognize']>,
    render: (body) => request('site-render', body) as ReturnType<SiteVisualAiTransport['render']>,
  };
}
