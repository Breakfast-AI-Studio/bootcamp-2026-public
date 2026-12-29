// 撮影用ブラウザーの描画が止まる Mac があるため、起動時に --in-process-gpu を足す
const cp = require("node:child_process");
const { spawn } = cp;
cp.spawn = function (cmd, args, ...rest) {
  if (/chrome-headless-shell$/.test(cmd) && Array.isArray(args)) args = ["--in-process-gpu", ...args];
  return spawn.call(this, cmd, args, ...rest);
};
require("node:module").syncBuiltinESMExports();
