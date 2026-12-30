// Uploads one mini program with WeChat's own tool. Started by mini_program.py with a clean environment.
// Standard input: {"tool", "project", "appId", "privateKey", "version", "description"}. The key never touches the disk.
// Argument: the file for the result, because the tool writes its own notes to the standard output.
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const job = JSON.parse(readFileSync(0, 'utf8'));
const finish = result => { writeFileSync(process.argv[2], JSON.stringify(result)); process.exit(0); };

(async () => {
  const ci = require(join(job.tool, 'node_modules/miniprogram-ci'));
  const project = new ci.Project({ appid: job.appId, type: 'miniProgram', projectPath: job.project, privateKey: job.privateKey });
  await ci.upload({ project, version: job.version, desc: job.description, robot: 1, setting: { useProjectConfig: true }, onProgressUpdate() {} });
  finish({ uploaded: true });
})().catch(error => finish({ uploaded: false, code: String(error && error.code || ''), message: String(error && error.message || error).slice(0, 2000) }));
