# Module patterns

## Anatomy
```
src/domain/<name>/
├── enterprise/entities/<noun>.ts            # extends Entity<Props>
└── application/
    ├── use-cases/<verb>-<noun>.ts           # one class per operation
    ├── repositories/<noun>-repository.ts    # abstract class (persistence port)
    ├── gateways/<noun>-gateway.ts           # abstract class (external system port)
    ├── services/                            # pure helpers, only when shared
    └── <noun>-error-codes.ts                # only when the module has its own codes
src/infra/
├── database/sqlite/{repositories,mappers}/  # + migrations/NNNN-description.ts
├── telegram/{controllers,presenters}/
└── container/register-<name>.ts             # exports registerXxx()
```

## Entity
```ts
export interface OwnerProps { telegramUserId: number; pairedAt: Date }

export class Owner extends Entity<OwnerProps> {
  static create(props: OwnerProps, id?: string) { return new Owner(props, id) }
  get telegramUserId() { return this.props.telegramUserId }
}
```
Protected constructor, `static create`, getters. No framework imports.

## Use-case
```ts
@injectable()
export class RecordAuditUseCase {
  constructor(
    @inject("AuditRepository") private readonly auditRepository: AuditRepository,
    @inject("Clock") private readonly clock: Clock,
  ) {}

  async execute({ action, proposalId }: RecordAuditRequest) { ... }
}
```
- `@inject("Token")` on every constructor parameter; one public method, `execute`; typed request/response interfaces.
- Streaming operations return `AsyncGenerator<Event>` (see the contracts in `design.md`).
- No grammy, octokit, `node:sqlite`, `child_process` or `process.env`. Time comes from `"Clock"`.
- Return **data**, never pt-BR prose.

## Repository / gateway
Port is an abstract class in `domain`; adapter lives in `infra` and goes through a mapper. Register the adapter in `container/register-<module>.ts` and add `test/repositories/in-memory-<noun>-repository.ts` with the same semantics (uniqueness, ordering, "not found -> null").

## Mapper
`static toDomain(row)` / `static toPersistence(entity)`; SQLite columns are snake_case, domain is camelCase.

## Controller and presenter
```ts
export class RequestFixController extends BaseController {
  async handle(context: Context) {
    const useCase = this.resolveUseCase(RequestFixUseCase)
    for await (const event of useCase.execute({ ... })) {
      await ProposalPresenter.render(context, event)
    }
  }
}
```
Controllers: no business logic, no SQL, one use-case. Presenters are static classes owning pt-BR text, buttons and `sendLong`. Callback data format: `<action>:<id12>:<hash16>`.

## Checklist for a new capability
- [ ] Use-case + unit tests with in-memory repos / fake gateways (success and every error code)
- [ ] Port + adapter + mapper + in-memory repo + container registration
- [ ] Migration, if the schema changes (`database.md`)
- [ ] Controller + route + presenter text (pt-BR)
- [ ] Integration test if a real server/git/process is involved
