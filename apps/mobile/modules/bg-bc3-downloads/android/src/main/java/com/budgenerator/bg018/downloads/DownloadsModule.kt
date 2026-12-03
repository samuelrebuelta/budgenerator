package com.budgenerator.bg018.downloads

import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Local Expo QA module. Intentionally not autolinked by the product. */
class DownloadsModule : Module() {
  private val owner = DownloadsAuthority.Owner()

  override fun definition() = ModuleDefinition {
    Name("Bg018DownloadsCopy")

    OnActivityEntersForeground { authority.enterForeground(owner) }
    OnActivityEntersBackground { authority.revokeOwner(owner) }
    OnActivityDestroys { authority.revokeOwner(owner) }
    OnDestroy { authority.revokeOwner(owner, destroy = true) }

    Function("isCopyEnabled") { enabled && authority.isAvailable(owner, Build.VERSION.SDK_INT) }
    Function("reserve") { if (enabled) authority.reserve(owner, Build.VERSION.SDK_INT) else null }
    Function("isCurrent") { lease: String -> authority.isCurrent(owner, lease) }
    Function("revoke") { lease: String -> authority.revoke(owner, lease) }
    Function("copyRetirementStatus") { lease: String -> authority.retirement(owner, lease) }
    Function("fenceCopyProcess") { authority.fence() }
    Function("processRetirementStatus") { authority.processStatus() }

    Function("choose") { lease: String, subfolder: String, basename: String ->
      authority.choose(owner, lease, subfolder, basename)?.let {
        mapOf("status" to "selected", "token" to it.token, "name" to it.name)
      } ?: mapOf("status" to "revoked")
    }

    AsyncFunction("write") { lease: String, token: String, basename: String, bytes: ByteArray ->
      if (!enabled || Build.VERSION.SDK_INT < DOWNLOADS_MIN_API) return@AsyncFunction "failed"
      val context = appContext.reactContext?.applicationContext ?: return@AsyncFunction "failed"
      authority.write(owner, lease, token, basename, bytes, AndroidDownloads(context))
    }
  }

  private companion object {
    const val enabled = false
    val authority = DownloadsAuthority()
  }
}
