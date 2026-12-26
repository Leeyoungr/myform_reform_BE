import net from 'net';

// ES 장애 흉내용 TCP 프록시
export class EsProxy {
  private server?: net.Server;
  private sockets = new Set<net.Socket>();
  private port = 0;
  private frozen = false;

  constructor(private readonly target: URL) {}

  get url() {
    return `https://localhost:${this.port}`;
  }

  async start() {
    this.server = net.createServer((client) => {
      const upstream = net.connect(
        Number(this.target.port || 443),
        this.target.hostname
      );
      for (const socket of [client, upstream]) {
        this.sockets.add(socket);
        socket.on('error', () => socket.destroy());
        socket.on('close', () => {
          this.sockets.delete(socket);
          client.destroy();
          upstream.destroy();
        });
      }
      if (!this.frozen) client.pipe(upstream).pipe(client);
    });
    await new Promise<void>((resolve) =>
      this.server!.listen(this.port, 'localhost', resolve)
    );
    this.port = (this.server!.address() as net.AddressInfo).port;
  }

  // 연결은 되지만 응답 없음 (풀린 뒤에도 옛 연결은 무응답)
  freeze() {
    this.frozen = true;
    this.sockets.forEach((socket) => socket.unpipe().pause());
  }

  thaw() {
    this.frozen = false;
  }

  async stop() {
    this.sockets.forEach((socket) => socket.destroy());
    await new Promise((resolve) => this.server!.close(resolve));
  }
}
