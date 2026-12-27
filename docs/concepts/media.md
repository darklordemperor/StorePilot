# Where does a product picture go?

[README](../../README.md) · [Walkthrough](../concepts.md) · At the register

A product photograph may be on disk or in object storage. Selecting the S3 adapter requires the driver setting and public base URL.

```mermaid
flowchart TD
    A["Choose storage"] --> B["Try object upload"] --> C["Optional disk copy"]
```

## Follow the implementation

[image-upload.util.ts · L119–124](../../nestbackend/src/common/image-upload.util.ts#L119-L124)

```ts
  if (
    process.env.MEDIA_STORAGE_DRIVER === 's3' &&
    process.env.S3_PUBLIC_BASE_URL
  ) {
    return new S3MediaStorage({
      endpoint: process.env.S3_ENDPOINT || '',
```

A failed bucket request throws IMAGE_UPLOAD_FAILED before any local copy. S3_LOCAL_FALLBACK controls the extra disk write when execution reaches it. Separate servers may see different files without shared storage.

[image-upload.util.ts · L84–101](../../nestbackend/src/common/image-upload.util.ts#L84-L101)

```ts
      } catch (err) {
        this.logger.error(
          `S3/R2 upload error for ${key}: ${err instanceof Error ? err.message : String(err)}`,
        );
        // The returned URL points at the bucket, so saving it would break the image.
        throw new ServiceUnavailableException({
          code: 'IMAGE_UPLOAD_FAILED',
          message: 'The image could not be stored. Try again.',
        });
      }
    }
    if (process.env.S3_LOCAL_FALLBACK !== 'false') {
      const uploadDir = resolveUploadSubdir(options.subdir);
      mkdirSync(uploadDir, { recursive: true });
      writeFileSync(join(uploadDir, options.filename), options.buffer);
    }
    const trimmedBase = this.config.publicBaseUrl.replace(/\/+$/, '');
    return `${trimmedBase}/${key}`;
```

## Check the outcome

Compare the chosen driver and fallback setting. Check the actual storage location before assuming a database backup includes the image.

Related · [What if the same SKU appears twice?](repeated-lines.md)

---

Previous · [What can someone with a receipt link see?](digital-receipts.md) · Next · [Why does a printed code differ from the label?](barcodes.md)
