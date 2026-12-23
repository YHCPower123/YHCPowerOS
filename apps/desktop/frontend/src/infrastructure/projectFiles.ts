import { invokeDesktopCommand } from "./desktopBridge";

export interface ProjectFile {
  name: string;
  sha256: string;
  bytes: number;
}

export type CloudProjectLoadState='idle'|'loading'|'ready'|'error';
export interface CloudProjectState {
  limit: number;
  used: number;
  uploadedProjectIds: string[];
  temporaryRelayEnabled?:boolean;
  serverTime?:string;
  /** Days that a newly saved project is kept; null keeps it long term. Absent on an older server. */
  retentionDays?:number|null;
  temporaryProjects?:TemporaryProject[];
  temporaryNotices?:Array<{noticeId:string;count:number;earliestDeadline:string;saveInstruction:string}>;
}
export interface TemporaryProject {projectId:string;versionId:string;sha256:string;expiresAt:string;status:'ACTIVE'|'ACKED'|'EXPIRED';visualSha256:string|null;source?:'DESKTOP'|'H5'}

export type MissingProjectFile = Pick<ProjectFile, "name" | "sha256">;
export const MAX_PROJECT_FILE_MIB = 50;
export const MAX_PROJECT_FILE_BYTES = MAX_PROJECT_FILE_MIB * 1024 * 1024;
export const MAX_RECOGNITION_FILE_BYTES = 5 * 1024 * 1024;

export async function addProjectFiles(projectId: string, files: readonly File[]): Promise<ProjectFile[]> {
  const oversized = files.find(file => file.size > MAX_PROJECT_FILE_BYTES);
  if (oversized) throw Error(`「${oversized.name}」超过单个文件 ${MAX_PROJECT_FILE_MIB} MiB 上限。`);
  if (files.length > 100 || !files.length || files.some(file => !file.size)
      || files.reduce((sum, file) => sum + file.size, 0) > 64 * 1024 * 1024) {
    throw Error("单次添加的文件总大小须在 64 MiB 以内，且不能包含空文件。");
  }
  const attachments = [];
  for (const file of files) {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
      reader.onerror = () => reject(Error("读取文件失败。"));
      reader.readAsDataURL(file);
    });
    attachments.push({ name: file.name, base64 });
  }
  return invokeDesktopCommand("add_project_attachments", { projectId, attachments });
}

export function listProjectFiles(projectId: string): Promise<ProjectFile[]> {
  return invokeDesktopCommand("list_project_attachments", { projectId });
}

export async function downloadProjectFile(projectId: string, file: ProjectFile) {
  const bytes = await invokeDesktopCommand<ArrayBuffer>("read_project_attachment", { projectId, sha256: file.sha256 });
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
