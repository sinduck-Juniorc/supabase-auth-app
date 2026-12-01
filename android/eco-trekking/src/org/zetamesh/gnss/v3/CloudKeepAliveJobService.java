package org.zetamesh.gnss.v3;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.util.Log;
import java.util.concurrent.Future;

public final class CloudKeepAliveJobService extends JobService {
    private static final int JOB_ID = 4021;
    // Run every 3 days (well inside Supabase Free Tier's 7-day inactivity window)
    private static final long PERIOD_MS = 3L * 24L * 60L * 60L * 1000L;
    private JobParameters activeJob;
    private Future<?> work;

    static boolean isScheduled(Context context) {
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            return scheduler != null && scheduler.getPendingJob(JOB_ID) != null;
        } catch (RuntimeException error) {
            return false;
        }
    }

    static void ensureScheduled(Context context) {
        try {
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            if (scheduler == null || scheduler.getPendingJob(JOB_ID) != null) return;
            JobInfo info = new JobInfo.Builder(JOB_ID,
                    new ComponentName(context, CloudKeepAliveJobService.class))
                    .setPeriodic(PERIOD_MS)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPersisted(true)
                    .build();
            if (scheduler.schedule(info) != JobScheduler.RESULT_SUCCESS) {
                Log.w("EcoTrekking", "Periodic cloud sync was not scheduled");
            }
        } catch (RuntimeException error) {
            Log.w("EcoTrekking", "Unable to schedule periodic cloud sync job", error);
        }
    }

    @Override public boolean onStartJob(JobParameters params) {
        activeJob = params;
        work = CloudSyncManager.runKeepAliveAndSync(getApplicationContext(), retry ->
                getMainExecutor().execute(() -> {
                    if (activeJob != params) return;
                    activeJob = null;
                    work = null;
                    jobFinished(params, retry);
                }));
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        activeJob = null;
        if (work != null) work.cancel(true);
        work = null;
        return true;
    }
}
