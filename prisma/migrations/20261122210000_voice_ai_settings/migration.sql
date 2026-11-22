-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_VoiceSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "voice" TEXT NOT NULL DEFAULT 'pt_BR-faber-medium',
    "speed" REAL NOT NULL DEFAULT 1,
    "volume" REAL NOT NULL DEFAULT 1,
    "engine" TEXT NOT NULL DEFAULT 'piper',
    "aiBaseUrl" TEXT NOT NULL DEFAULT 'wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime',
    "aiApiKey" TEXT NOT NULL DEFAULT '',
    "aiModel" TEXT NOT NULL DEFAULT 'qwen3-tts-flash-realtime',
    "aiLanguage" TEXT NOT NULL DEFAULT 'Portuguese',
    "aiVoice" TEXT NOT NULL DEFAULT 'Cherry',
    "aiInstructions" TEXT NOT NULL DEFAULT '',
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "VoiceSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_VoiceSettings" ("id", "speed", "updatedAt", "userId", "voice", "volume") SELECT "id", "speed", "updatedAt", "userId", "voice", "volume" FROM "VoiceSettings";
DROP TABLE "VoiceSettings";
ALTER TABLE "new_VoiceSettings" RENAME TO "VoiceSettings";
CREATE UNIQUE INDEX "VoiceSettings_userId_key" ON "VoiceSettings"("userId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

