import { container, InjectionToken } from "tsyringe"

/**
 * Binds every method to the instance so `controller.handle` can be passed to a
 * router/handler registration unbound, and resolves use-cases from the container.
 */
export abstract class BaseController {
  constructor() {
    const prototype = Object.getPrototypeOf(this)
    const self = this as unknown as Record<string, unknown>

    for (const method of Object.getOwnPropertyNames(prototype)) {
      const member = self[method]

      if (typeof member === "function" && method !== "constructor") {
        self[method] = member.bind(this)
      }
    }
  }

  resolveUseCase<T>(useCase: InjectionToken<T>) {
    return container.resolve(useCase)
  }
}
