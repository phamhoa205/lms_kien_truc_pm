import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';

export interface PortalGradeSyncItem {
  studentId: string;
  finalScore: number;
  status: string;
}

export interface PortalSyncPayload {
  courseOfferingId: string;
  semesterId: string;
  instructorId: string;
  entries: PortalGradeSyncItem[];
}

export interface PortalSyncResult {
  batchId: string;
  courseOfferingId: string;
  syncedCount: number;
  portalStatus: 'SYNCED_TO_ICTU_PORTAL';
  syncedAt: string;
}

export const ACADEMIC_PORTAL_ADAPTER_TOKEN = Symbol('UNILMS_ACADEMIC_PORTAL_ADAPTER');

/**
 * Adapter Pattern / Anti-Corruption Layer (Bảng 3.8):
 * Cách ly UniLMS khỏi giao thức SOAP/REST cũ của Cổng Đào tạo Đại học khi đồng bộ bảng điểm cuối kỳ.
 */
export interface IAcademicPortalAdapter {
  syncFinalGradebook(payload: PortalSyncPayload): Promise<PortalSyncResult>;
}

@Injectable()
export class AcademicPortalAdapter implements IAcademicPortalAdapter {
  private readonly logger = new Logger(AcademicPortalAdapter.name);

  public async syncFinalGradebook(payload: PortalSyncPayload): Promise<PortalSyncResult> {
    const batchId = `ICTU-SYNC-${randomUUID().slice(0, 8).toUpperCase()}`;
    const syncedAt = new Date().toISOString();

    // Anti-Corruption Layer translation to legacy portal schema (mocked for local demo)
    this.logger.log(
      `[ACL AcademicPortalAdapter] Synced ${payload.entries.length} grades for ${payload.courseOfferingId} (${payload.semesterId}) -> batch=${batchId}`,
    );

    return {
      batchId,
      courseOfferingId: payload.courseOfferingId,
      syncedCount: payload.entries.length,
      portalStatus: 'SYNCED_TO_ICTU_PORTAL',
      syncedAt,
    };
  }
}
