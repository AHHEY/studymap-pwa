import fs from 'node:fs';
import path from 'node:path';

const app = 'android/app';
const dest = path.join(app, 'src/main/java/com/studymap/review/plus');
if (!fs.existsSync(dest)) throw new Error('Generate the Plus Android project first');
for (const file of ['MainActivity.java', 'StudyExport.java']) {
  fs.copyFileSync(path.join('scripts/android', file), path.join(dest, file));
}
const gradle = path.join(app, 'build.gradle');
const version = Number(process.env.GITHUB_RUN_NUMBER || 1);
fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8')
  .replace(/versionCode \d+/, 'versionCode ' + version)
  .replace(/versionName "[^"]+"/, 'versionName "1.1.' + version + '"'));
