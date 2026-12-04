const assert = require('node:assert/strict');
const { Client } = require('./server/node_modules/@modelcontextprotocol/sdk/dist/cjs/client/index.js');
const { InMemoryTransport } = require('./server/node_modules/@modelcontextprotocol/sdk/dist/cjs/inMemory.js');
const { setupMcpServer } = require('./server/dist/mcp-server.js');
const { OPENGRAVITY_TOOLS } = require('./server/dist/tools-schema.js');
const { ResultPages } = require('./server/dist/agent-tools.js');
(async () => {
 process.env.OPENGRAVITY_MCP_LEAN='1';
 delete process.env.OPENGRAVITY_CONTENT_BOUNDARIES;
 delete process.env.AGENT_BROWSER_CONTENT_BOUNDARIES;
 process.env.OPENGRAVITY_MAX_OUTPUT='1000';
 const calls=[];
 const relay={sendCommand:async(action,args)=>{calls.push({action,args});return {text:'abcdef'.repeat(4000)}}};
 const {server}=setupMcpServer(relay,'core');
 const [a,b]=InMemoryTransport.createLinkedPair();
 const client=new Client({name:'test',version:'1'});
 await server.connect(a); await client.connect(b);
 try {
 const list=await client.listTools(); assert.equal(list.tools.length,3);
 const originalChars=JSON.stringify(OPENGRAVITY_TOOLS.map(({name,description,inputSchema})=>({name,description,inputSchema}))).length;
 const leanChars=JSON.stringify(list.tools).length;
 assert.ok(leanChars < originalChars / 5);
 console.log(JSON.stringify({fullSchemaChars:originalChars,leanSchemaChars:leanChars,reductionPercent:Math.round((1-leanChars/originalChars)*100)}));
 const search=await client.callTool({name:'browser_tools',arguments:{query:'snapshot'}}); assert.match(search.content[0].text,/browser_get_dom_tree/);
 const schema=await client.callTool({name:'browser_tools',arguments:{name:'browser_get_page_text'}}); assert.match(schema.content[0].text,/inputSchema/);
 const result=await client.callTool({name:'browser_call',arguments:{name:'browser_get_page_text'}});
 let page=JSON.parse(result.content[0].text), full=page.text;
 while(page.nextOffset!==null){const next=await client.callTool({name:'browser_result',arguments:{resultId:page.resultId,offset:page.nextOffset}});page=JSON.parse(next.content[0].text);full+=page.text;}
 assert.equal(JSON.parse(full).text,'abcdef'.repeat(4000));assert.equal(calls.length,1);
 assert.ok(result.content[0].text.length < 1400);
 const denied=await client.callTool({name:'browser_call',arguments:{name:'browser_network_route',arguments:{}}});assert.equal(denied.isError,true);
 const batch=await client.callTool({name:'browser_call',arguments:{name:'browser_batch_execute',arguments:{steps:[{action:'NETWORK_ROUTE'}]}}});assert.equal(batch.isError,true);assert.equal(calls.length,1);
 const badOffset=await client.callTool({name:'browser_result',arguments:{resultId:page.resultId,offset:-1}});assert.equal(badOffset.isError,true);
 const badArgs=await client.callTool({name:'browser_call',arguments:{name:'browser_get_page_text',arguments:[]}});assert.equal(badArgs.isError,true);
 let now=0;const cache=new ResultPages(10,40,100,()=>now);const old=JSON.parse(cache.capture('a'.repeat(30)));cache.capture('b'.repeat(30));assert.throws(()=>cache.read(old.resultId));const current=JSON.parse(cache.capture('c'.repeat(30)));now=101;assert.throws(()=>cache.read(current.resultId));
 process.env.OPENGRAVITY_CONTENT_BOUNDARIES='1';
 const wrapped=await client.callTool({name:'browser_result',arguments:{resultId:page.resultId,offset:0}});assert.match(wrapped.content[0].text,/UNTRUSTED_PAGE_CONTENT/);delete process.env.OPENGRAVITY_CONTENT_BOUNDARIES;
 console.log('PASS: MCP discovery, schema loading, complete paged recovery without repeated execution, scoped dispatch, batch denial, cache eviction and expiry');
 } finally {await client.close();await server.close();}
 delete process.env.OPENGRAVITY_MCP_LEAN;
 const full=setupMcpServer(relay,'core');
 const [c,d]=InMemoryTransport.createLinkedPair();
 const fullClient=new Client({name:'full-test',version:'1'});
 await full.server.connect(c);await fullClient.connect(d);
 try {
  assert.equal((await fullClient.listTools()).tools.length,28);
  assert.equal((await fullClient.callTool({name:'browser_network_route',arguments:{}})).isError,true);
  assert.equal((await fullClient.callTool({name:'browser_batch_execute',arguments:{steps:[{action:'BATCH_EXECUTE',params:{steps:[{action:'NETWORK_ROUTE'}]}}]}})).isError,true);
  assert.equal(calls.length,1);
  console.log('PASS: full mode compatibility and nested batch profile checks');
 } finally {await fullClient.close();await full.server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
