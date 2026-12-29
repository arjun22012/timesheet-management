import mammoth from "mammoth";

import { answer } from "./workerAnswer";

answer(async (arrayBuffer) => {
  const { value } = await mammoth.convertToHtml({ arrayBuffer }, { externalFileAccess: false });
  return value;
});
