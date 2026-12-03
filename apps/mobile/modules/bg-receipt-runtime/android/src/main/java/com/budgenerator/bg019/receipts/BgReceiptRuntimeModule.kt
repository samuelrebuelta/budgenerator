package com.budgenerator.bg019.receipts

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BgReceiptRuntimeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BgReceiptRuntime")

    Function("readIdentity") {
      appContext.reactContext?.applicationContext?.packageName?.let { mapOf("applicationId" to it) }
    }
  }
}
