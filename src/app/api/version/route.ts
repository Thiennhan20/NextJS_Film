import { NextResponse } from 'next/server';
import {
  DEFAULT_VERSION_DESCRIPTION,
  DEFAULT_VERSION_MESSAGE,
  formatCommitMessageForUsers,
} from '@/lib/versionUtils';

export const dynamic = 'force-dynamic';

const VERSION_FALLBACK_TIME = new Date().toISOString();

export async function GET() {
  const hash = (
    process.env.VERCEL_GIT_COMMIT_SHA ||
    process.env.APP_VERSION_HASH ||
    process.env.NEXT_PUBLIC_APP_VERSION_HASH ||
    'dev'
  ).trim();

  const rawMessage =
    process.env.VERCEL_GIT_COMMIT_MESSAGE ||
    process.env.APP_VERSION_MESSAGE ||
    '';

  const message = formatCommitMessageForUsers(rawMessage, DEFAULT_VERSION_MESSAGE);

  const updatedAt =
    process.env.VERCEL_DEPLOYMENT_CREATED_AT ||
    process.env.VERCEL_GIT_COMMIT_DATE ||
    process.env.BUILD_TIME ||
    process.env.APP_VERSION_UPDATED_AT ||
    VERSION_FALLBACK_TIME;

  return NextResponse.json(
    {
      hash,
      changelog: [message],
      description: DEFAULT_VERSION_DESCRIPTION,
      updatedAt,
    },
    {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
