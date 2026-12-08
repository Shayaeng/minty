export const integrationPath=(path:string)=>path==='/mcp'||path.startsWith('/mcp/')||path==='/api/v1'||path.startsWith('/api/v1/')||path.startsWith('/oauth/')||path.startsWith('/.well-known/oauth-');
