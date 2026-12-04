package com.budgenerator.bg018.downloads

import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.provider.MediaStore.MediaColumns
import android.system.Os
import android.system.OsConstants

/** Fixed MediaStore collection, not a document URI adapter. Only item URIs returned by insert reach I/O. */
internal class AndroidDownloads(private val context: Context) : DownloadsDisk {
  private val resolver = context.contentResolver
  override val owner: String = context.packageName

  override fun snapshot() = VolumeSnapshot(
    MediaStore.getVersion(context, volume),
    MediaStore.getGeneration(context, volume),
  )

  override fun insert(target: DownloadTarget): String? = resolver.insert(collection, ContentValues().apply {
    put(MediaColumns.DISPLAY_NAME, target.name)
    put(MediaColumns.RELATIVE_PATH, target.path)
    put(MediaColumns.MIME_TYPE, "application/octet-stream")
    put(MediaColumns.IS_PENDING, 1)
  })?.toString()

  override fun read(uri: String): DownloadRow? = checkNotNull(
    resolver.query(item(uri), columns, matchPending(), null),
  ).use { cursor ->
    if (!cursor.moveToFirst()) return null
    val row = DownloadRow(
      cursor.getLong(0), checkNotNull(cursor.getString(1)), checkNotNull(cursor.getString(2)),
      checkNotNull(cursor.getString(3)), cursor.getInt(4), cursor.getInt(5), cursor.getLong(6),
      if (cursor.isNull(7)) -1 else cursor.getLong(7),
    )
    check(!cursor.isNull(0) && !cursor.isNull(4) && !cursor.isNull(5) && !cursor.isNull(6))
    check(cursor.getString(8) == volume && !cursor.moveToNext())
    row
  }

  override fun open(uri: String): DownloadSink? {
    // "rw" explicitly omits truncation. No second open, dup or stream wrapper around this PFD.
    val descriptor = resolver.openFileDescriptor(item(uri), "rw") ?: return null
    return object : DownloadSink {
      override fun isEmptyRegular(): Boolean {
        val stat = Os.fstat(descriptor.fileDescriptor)
        return OsConstants.S_ISREG(stat.st_mode) && stat.st_size == 0L
      }

      override fun write(bytes: ByteArray, offset: Int, length: Int): Int =
        Os.write(descriptor.fileDescriptor, bytes, offset, length)

      override fun close() = descriptor.close()
    }
  }

  override fun publish(uri: String, pending: DownloadRow): Int = resolver.update(
    item(uri), ContentValues().apply { put(MediaColumns.IS_PENDING, 0) }, exactPending(uri, pending),
  )

  override fun openFinal(uri: String) = resolver.openInputStream(item(uri))

  override fun deletePending(uri: String, pending: DownloadRow): Int =
    resolver.delete(item(uri), exactPending(uri, pending))

  private fun exactPending(uri: String, row: DownloadRow): Bundle {
    check(row.id == itemId(uri) && row.owner == owner && row.pending == 1 && row.trashed == 0)
    return matchPending().apply {
      putString(ContentResolver.QUERY_ARG_SQL_SELECTION, guardColumns.joinToString(" AND ") { "$it = ?" })
      putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, arrayOf(
        row.id.toString(), row.owner, row.path, row.name, "1", "0", row.generation.toString(), volume,
      ))
    }
  }

  private fun item(uri: String): Uri = ContentUris.withAppendedId(collection, checkNotNull(itemId(uri))).also {
    check(uri == it.toString())
  }

  private companion object {
    const val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
    val collection: Uri = MediaStore.Downloads.getContentUri(volume)
    val columns = arrayOf(
      MediaColumns._ID, MediaColumns.OWNER_PACKAGE_NAME, MediaColumns.RELATIVE_PATH,
      MediaColumns.DISPLAY_NAME, MediaColumns.IS_PENDING, MediaColumns.IS_TRASHED,
      MediaColumns.GENERATION_ADDED, MediaColumns.SIZE, MediaColumns.VOLUME_NAME,
    )
    val guardColumns = columns.filter { it != MediaColumns.SIZE }

    fun matchPending() = Bundle().apply {
      putInt(MediaStore.QUERY_ARG_MATCH_PENDING, MediaStore.MATCH_INCLUDE)
      putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_EXCLUDE)
    }
  }
}
