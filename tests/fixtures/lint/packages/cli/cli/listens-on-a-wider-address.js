const LOOPBACK_ADDRESS = '0.0.0.0';

export const serve = (server, port) => server.listen(port, LOOPBACK_ADDRESS);
