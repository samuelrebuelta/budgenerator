#include "ProductStorage.h"
#include <jni.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>

// Java transports standard UTF-8 bytes, not JNI modified UTF-8. Never truncate a value at NUL.
static int input(JNIEnv *env, jbyteArray array, size_t max, char **out) {
  if (!array) return 1;
  jsize n = (*env)->GetArrayLength(env, array);
  if ((size_t)n > max) return 0;
  *out = malloc((size_t)n + 1);
  if (!*out) return 0;
  (*env)->GetByteArrayRegion(env, array, 0, n, (jbyte *)*out);
  (*out)[n] = 0;
  return !(*env)->ExceptionCheck(env) && memchr(*out, 0, (size_t)n) == NULL;
}

JNIEXPORT jint JNICALL Java_bg018_productjournal_ProductJournalStorage_nativeStorage(
    JNIEnv *env, jobject self, jbyteArray base, jint operation, jbyteArray uid, jlong epoch,
    jlong revision, jbyteArray editable, jlongArray data, jbyteArray output, jbyteArray attempt,
    jbyteArray installation, jlong prepared_generation, jboolean discard, jbyteArray proof) {
  (void)self;
  char *root = NULL, *actor = NULL, *value = NULL, *bytes = NULL, *raw = NULL, *installation_id = NULL;
  Bg018StorageResult rc = BG018_STORAGE_INVALID;
  Bg018StorageOutput row;
  if (!base || !data || (*env)->GetArrayLength(env, data) != 6 || epoch < 0 || revision < 0 || prepared_generation < 0 ||
      (proof && (*env)->GetArrayLength(env, proof) != 36) ||
      ((operation == BG018_PREPARE_DISPATCH || operation == BG018_READ_BACK || operation == BG018_CAPTURE_EXIT) && !proof) ||
      !input(env, base, PATH_MAX - 1, &root) || !input(env, uid, 1500, &actor) ||
      !input(env, editable, BG018_STORAGE_EDITABLE_MAX, &value) ||
      !input(env, attempt, BG018_STORAGE_ATTEMPT_MAX, &raw) || !input(env, installation, 36, &installation_id)) goto done;
  size_t capacity = output ? (size_t)(*env)->GetArrayLength(env, output) : 0;
  if (capacity > BG018_STORAGE_ATTEMPT_MAX + 1) goto done;
  if (capacity && !(bytes = malloc(capacity))) { rc = BG018_STORAGE_UNAVAILABLE; goto done; }
  const Bg018StorageCall call = {.operation = (Bg018StorageOperation)operation, .uid = actor,
    .epoch = (uint64_t)epoch, .expected_revision = (uint64_t)revision, .editable = value,
    .output = bytes, .capacity = capacity, .attempt = raw, .installation_id = installation_id,
    .prepared_generation = (uint64_t)prepared_generation, .discard = discard};
  rc = bg018_storage(root, NULL, &call, &row);
  if (rc == BG018_STORAGE_OK) {
    size_t size = operation == BG018_READ_SLOT ? row.editable_size : row.attempt_size;
    const jlong values[] = {row.state, (jlong)row.epoch, (jlong)row.revision, (jlong)size,
                            row.has_prepared, (jlong)row.prepared_generation};
    (*env)->SetLongArrayRegion(env, data, 0, 6, values);
    if (output && size) (*env)->SetByteArrayRegion(env, output, 0, (jsize)size, (jbyte *)bytes);
    if (proof && row.installation_id[0]) (*env)->SetByteArrayRegion(env, proof, 0, 36, (const jbyte *)row.installation_id);
  }
done:
  free(installation_id);
  free(raw);
  free(bytes);
  free(value);
  free(actor);
  free(root);
  return rc;
}

// Only the private Kotlin method calls this, after atomically consuming its scoped permission.
static int approved_new(void *context) { (void)context; return 1; }

JNIEXPORT jint JNICALL Java_bg018_productjournal_ProductJournalStorage_nativeProvision(
    JNIEnv *env, jobject self, jbyteArray base) {
  (void)self;
  char *root = NULL;
  Bg018StorageResult rc = BG018_STORAGE_INVALID;
  if (base && input(env, base, PATH_MAX - 1, &root)) {
    const Bg018ProvisionCall call = {.consume_new = approved_new};
    rc = bg018_provision(root, &call);
  }
  free(root);
  return rc;
}

typedef struct { JNIEnv *env; jobject verifier; jmethodID method; } AdmissionVerifier;

static int consume_admission(void *context, const char *uid, Bg018ExpectedAccount expected) {
  (void)uid;
  (void)expected;
  // Kotlin has detached the verifier from a one-shot permit scoped to these exact arguments.
  AdmissionVerifier *call = context;
  JNIEnv *env = call->env;
  jboolean approved = (*env)->CallBooleanMethod(env, call->verifier, call->method);
  return !(*env)->ExceptionCheck(env) && approved == JNI_TRUE;
}

JNIEXPORT jint JNICALL Java_bg018_productjournal_ProductJournalStorage_nativeAdmitOrdinaryBudget(
    JNIEnv *env, jobject self, jbyteArray base, jobject verifier, jbyteArray uid, jint state,
    jlong epoch, jlong generation, jbyteArray editable, jlongArray data) {
  (void)self;
  char *root = NULL, *actor = NULL, *value = NULL;
  Bg018StorageResult rc = BG018_STORAGE_INVALID;
  if (!base || !verifier || !uid || !editable || !data || (*env)->GetArrayLength(env, data) != 2 ||
      epoch < 0 || generation < 0 || !input(env, base, PATH_MAX - 1, &root) ||
      !input(env, uid, 1500, &actor) || !input(env, editable, BG018_STORAGE_EDITABLE_MAX, &value)) goto done;
  jclass klass = (*env)->GetObjectClass(env, verifier);
  if (!klass) goto done;
  jmethodID method = (*env)->GetMethodID(env, klass, "getAsBoolean", "()Z");
  (*env)->DeleteLocalRef(env, klass);
  if (!method) goto done;
  AdmissionVerifier callback = {env, verifier, method};
  const Bg018AdmissionPermission permission = {consume_admission, &callback};
  const Bg018ExpectedAccount expected = {(Bg018ExpectedAccountState)state, (uint64_t)epoch, (uint64_t)generation};
  Bg018AdmissionReceipt receipt;
  rc = bg018_admit_ordinary_budget(root, NULL, &permission, actor, expected, value, &receipt);
  if (rc == BG018_STORAGE_OK) {
    const jlong values[] = {(jlong)receipt.epoch, (jlong)receipt.generation};
    (*env)->SetLongArrayRegion(env, data, 0, 2, values);
  }
done:
  free(value);
  free(actor);
  free(root);
  return rc;
}
