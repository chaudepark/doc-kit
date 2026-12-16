import http from 'node:http';

const LOOPBACK_ADDRESS = '127.0.0.1';

export const serve = port => http.createServer().listen(port, LOOPBACK_ADDRESS);
export const serveOnTheLiteral = port => http.createServer().listen(port, '127.0.0.1');
export const serveByOption = port => http.createServer().listen({ port, host: '127.0.0.1' });
