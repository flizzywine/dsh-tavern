package io.github.flizzywine.dshtavern.bionic;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;

import java.io.File;
import java.io.IOException;

/** 覆盖安装新版后系统会杀掉旧进程：收到 MY_PACKAGE_REPLACED 时重新拉起服务（顺带完成程序文件替换），再打开界面。 */
public final class UpdatedReceiver extends BroadcastReceiver {
    private static final String STATUS = "io.github.flizzywine.dshtavern.bionic.INSTALL_STATUS";

    private static SharedPreferences attempt(Context context) {
        return context.getSharedPreferences("apk-install", Context.MODE_PRIVATE);
    }

    // commit 可能导致当前进程退出，必须先落盘。记录写入 session 的 APK，而非可能已刷新的更新列表。
    static Intent prepare(Context context, int id, File apk) throws Exception {
        PackageManager pm = context.getPackageManager();
        PackageInfo target = pm.getPackageArchiveInfo(apk.getAbsolutePath(), 0);
        String pkg = context.getPackageName();
        if (target == null || !pkg.equals(target.packageName)) throw new IOException("安装包与当前应用不匹配");
        PackageInfo before = pm.getPackageInfo(pkg, 0);
        if (!attempt(context).edit().clear().putInt("id", id).putString("pkg", pkg)
                .putLong("code", target.getLongVersionCode()).putString("name", target.versionName)
                .putLong("before", before.lastUpdateTime).putString("file", apk.getAbsolutePath()).commit()) {
            throw new IOException("无法保存安装进度");
        }
        return new Intent(context, UpdatedReceiver.class).setAction(STATUS).putExtra("attempt", id);
    }

    static void discard(Context context, int id) {
        SharedPreferences p = attempt(context);
        if (p.getInt("id", -1) == id) p.edit().clear().commit();
    }

    static void restore(Context context) {
        reconcile(context, null);
    }

    private static void reconcile(Context context, Intent event) {
        SharedPreferences p = attempt(context);
        int id = p.getInt("id", -1);
        String pkg = context.getPackageName();
        if (id < 0 || !pkg.equals(p.getString("pkg", null))) return;
        int status = PackageInstaller.STATUS_FAILURE;
        if (event != null) {
            String reported = event.getStringExtra(PackageInstaller.EXTRA_PACKAGE_NAME);
            if (event.getIntExtra("attempt", -1) != id
                    || event.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, id) != id
                    || (reported != null && !pkg.equals(reported))) return;
            status = event.getIntExtra(PackageInstaller.EXTRA_STATUS, status);
        }

        boolean installed = event != null && status == PackageInstaller.STATUS_SUCCESS;
        try {
            PackageInfo current = context.getPackageManager().getPackageInfo(pkg, 0);
            // 同版本重装时，原有包本身不能证明本次安装成功。
            installed |= current.lastUpdateTime > p.getLong("before", Long.MAX_VALUE)
                    && current.getLongVersionCode() == p.getLong("code", -1)
                    && java.util.Objects.equals(current.versionName, p.getString("name", null));
        } catch (PackageManager.NameNotFoundException ignored) {
            // 仍可接受本次 session 的明确成功回调。
        }

        String file = p.getString("file", "");
        String state = TavernService.updateState;
        boolean ownsCard = "idle".equals(state) || "installing".equals(state)
                || ("ready".equals(state) && file.equals(TavernService.apkFile));
        if (installed) {
            long code = p.getLong("code", -1);
            discard(context, id);
            if (file.equals(TavernService.apkFile)) TavernService.apkFile = null;
            org.json.JSONObject release = TavernService.apkRelease;
            org.json.JSONObject notice = TavernService.apkNotice;
            if (release != null && release.optLong("versionCode") == code) TavernService.apkRelease = null;
            if (notice != null && notice.optLong("versionCode") == code) TavernService.apkNotice = null;
            if (ownsCard) {
                TavernService.updateMessage = "安装包已更新";
                TavernService.updateState = "idle";
            }
            return;
        }
        if (!ownsCard) return;
        String failure = p.getString("failure", null);
        if (event != null && failure == null) {
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = event.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) {
                    try {
                        context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                        return;
                    } catch (RuntimeException ignored) {
                        // 系统无法显示安装确认页，允许重试。
                    }
                }
                failure = "无法打开安装确认页，请重试";
            } else {
                failure = status == PackageInstaller.STATUS_FAILURE_ABORTED ? "安装已取消，可重新安装"
                        : "安装没有完成：" + event.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            }
        }
        if (failure == null && context.getPackageManager().getPackageInstaller().getSessionInfo(id) == null) {
            failure = "安装没有完成，请重试";
        }
        if (failure != null && !p.contains("failure")) p.edit().putString("failure", failure).apply();
        boolean retry = failure != null && new File(file).isFile();
        TavernService.apkFile = retry ? file : null;
        TavernService.updateMessage = failure == null ? "正在等待安装完成" : failure;
        TavernService.updateState = failure == null ? "installing" : retry ? "ready" : "error";
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (STATUS.equals(intent.getAction())) {
            reconcile(context, intent);
            return;
        }
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        restore(context);
        try {
            context.startForegroundService(TavernService.intent(context, TavernService.ACTION_START));
        } catch (Exception ignored) {
            // 部分系统不允许此时启动前台服务：用户下次打开应用时会照常启动。
        }
    }
}
