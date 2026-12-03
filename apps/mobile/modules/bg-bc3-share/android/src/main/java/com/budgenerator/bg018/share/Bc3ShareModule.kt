package com.budgenerator.bg018.share

import android.content.ClipData
import android.content.Intent
import androidx.core.content.FileProvider
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Private FileProvider limited to `cache/bc3-share/shared/` (see `bg018_bc3_share_paths.xml`). */
class Bc3ShareFileProvider : FileProvider()

/**
 * «Compartir copia BC3» on Android. The copy is offered through a content URI whose read grant
 * travels only with the share intent (FLAG_GRANT_READ_URI_PERMISSION): no grantUriPermission,
 * no persistable grant, no write access and no shared storage. It does not claim the file was
 * saved anywhere: the receiving app decides what to do with it.
 */
class Bc3ShareModule : Module() {
  private var store: Bc3ShareStore? = null

  private fun store(): Bc3ShareStore? {
    store?.let { return it }
    val context = appContext.reactContext?.applicationContext ?: return null
    return Bc3ShareStore(context.cacheDir).also { store = it }
  }

  override fun definition() = ModuleDefinition {
    Name("Bg018Bc3Share")

    OnDestroy { store?.discardAll() }

    Function("isShareAvailable") { appContext.reactContext != null }

    AsyncFunction("prepare") { basename: String, bytes: ByteArray, sha256: String ->
      store()?.prepare(basename, bytes, sha256)
    }

    Function("discard") { token: String -> store()?.discard(token) ?: true }

    Function("discardAll") { store()?.discardAll() ?: true }

    /** Exact evidence for the session authority: "clear" or "unknown", never inferred. */
    Function("isolation") { store()?.isolation() ?: Bc3ShareStore.UNKNOWN }

    Function("share") { token: String, title: String ->
      val activity = appContext.currentActivity ?: return@Function "failed"
      val file = store()?.take(token) ?: return@Function "failed"
      try {
        val uri = FileProvider.getUriForFile(
          activity,
          activity.packageName + ".bg018.bc3share",
          file,
        )
        val send = Intent(Intent.ACTION_SEND).apply {
          type = "application/octet-stream"
          putExtra(Intent.EXTRA_STREAM, uri)
          clipData = ClipData.newRawUri(file.name, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(send, title).apply {
          clipData = send.clipData
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivity(chooser)
        "launched"
      } catch (_: Exception) {
        store()?.dropShared(file)
        "failed"
      }
    }
  }
}
