const fs = require('fs');
const path = require('path');

const userProfile = process.env.USERPROFILE || process.env.HOME || '';
const targetDirs = process.env.ANTIGRAVITY_MCP_DIR
  ? [process.env.ANTIGRAVITY_MCP_DIR]
  : [
      path.join(userProfile, '.gemini', 'antigravity', 'mcp', 'opengravity'),
      path.join(userProfile, '.gemini', 'antigravity-ide', 'mcp', 'opengravity')
    ];

const { OPENGRAVITY_TOOLS } = require('./server/dist/tools-schema.js');

for (const targetDir of targetDirs) {
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  for (const existing of fs.readdirSync(targetDir)) {
    if (existing.endsWith('.json')) {
      fs.unlinkSync(path.join(targetDir, existing));
    }
  }

  for (const tool of OPENGRAVITY_TOOLS) {
    const schemaPath = path.join(targetDir, `${tool.name}.json`);
    const toolJson = {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema
    };
    fs.writeFileSync(schemaPath, JSON.stringify(toolJson, null, 2));
  }

  console.log(`Generated ${OPENGRAVITY_TOOLS.length} MCP schemas at: ${targetDir}`);
}
