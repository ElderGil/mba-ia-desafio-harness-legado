export class HealthService {
  constructor(private checkDb: () => Promise<void>) {}

  check(): Promise<void> {
    return this.checkDb()
  }
}
