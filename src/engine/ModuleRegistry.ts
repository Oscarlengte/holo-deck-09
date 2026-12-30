import type { HologramModule } from "./types";

export class ModuleRegistry {
  private modules: HologramModule[] = [];

  register(mod: HologramModule, replaceIfExists = true): void {
    const idx = this.modules.findIndex((m) => m.id === mod.id);
    if (idx >= 0) {
      if (replaceIfExists) {
        this.modules[idx] = mod;
      }
    } else {
      this.modules.push(mod);
    }
  }

  unregister(id: string): void {
    this.modules = this.modules.filter((m) => m.id !== id);
  }

  getAll(): HologramModule[] {
    return [...this.modules];
  }

  getById(id: string): HologramModule | undefined {
    return this.modules.find((m) => m.id === id);
  }

  getAdjacent(currentId: string, dir: "prev" | "next"): HologramModule | undefined {
    if (this.modules.length === 0) return undefined;
    const idx = Math.max(
      0,
      this.modules.findIndex((m) => m.id === currentId)
    );
    const nextIdx =
      dir === "next"
        ? (idx + 1) % this.modules.length
        : (idx - 1 + this.modules.length) % this.modules.length;
    return this.modules[nextIdx];
  }
}
