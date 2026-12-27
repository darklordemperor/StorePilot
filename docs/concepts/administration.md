# Can an owner lock themselves out through user management?

[README](../../README.md) · [Walkthrough](../concepts.md) · Console and access

An owner cleaning up old accounts could accidentally select their own row. The update path compares the acting ID before allowing a ban or demotion.

```mermaid
flowchart TD
    A["Compare actor and target"] --> B["Check requested change"] --> C["Reject unsafe action"]
```

## Follow the implementation

[users.service.ts · L101–109](../../nestbackend/src/users/users.service.ts#L101-L109)

```ts
  async update(id: string, dto: UpdateUserDto, actorId: string) {
    if (id === actorId) {
      if (dto.isBanned === true) {
        throw new BadRequestException('You cannot ban your own account');
      }
      if (dto.role !== undefined && dto.role !== Role.OWNER) {
        throw new BadRequestException('You cannot demote your own account');
      }
    }
```

Removal checks self-deletion separately. These checks protect the acting account and do not by themselves establish a minimum owner count across every operation.

[users.service.ts · L220–226](../../nestbackend/src/users/users.service.ts#L220-L226)

```ts
  async remove(id: string, actorId?: string) {
    if (actorId && id === actorId) {
      throw new BadRequestException('You cannot delete your own account');
    }

    const removed = await this.prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw<
```

## Check the outcome

Compare matching IDs in both methods. Expect rejection before the write. Check the controller role guard separately when reviewing delegation.

Related · [Will a preview create duplicate products?](catalog.md)

---

Previous · [What if the authenticator is unavailable?](second-factor.md) · Next · [Why might the browser block an API connection?](browser-policy.md)
