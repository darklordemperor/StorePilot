# PostgreSQL's own tools, and gpg to encrypt the backups. scripts/backup.sh is mounted.
FROM postgres:16-alpine
RUN apk add --no-cache gnupg
