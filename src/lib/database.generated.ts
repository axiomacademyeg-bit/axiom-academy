export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      assignment_alerts: {
        Row: {
          acknowledged_at: string | null
          acknowledged_by: string | null
          alert_type: string
          assigned_to_admin_id: string | null
          assignment_id: string
          created_at: string
          dedup_key: string
          escalate_at: string | null
          id: string
          payload: Json
          severity: string
          status: string
        }
        Insert: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          alert_type: string
          assigned_to_admin_id?: string | null
          assignment_id: string
          created_at?: string
          dedup_key: string
          escalate_at?: string | null
          id?: string
          payload?: Json
          severity: string
          status?: string
        }
        Update: {
          acknowledged_at?: string | null
          acknowledged_by?: string | null
          alert_type?: string
          assigned_to_admin_id?: string | null
          assignment_id?: string
          created_at?: string
          dedup_key?: string
          escalate_at?: string | null
          id?: string
          payload?: Json
          severity?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignment_alerts_acknowledged_by_fkey"
            columns: ["acknowledged_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_alerts_assigned_to_admin_id_fkey"
            columns: ["assigned_to_admin_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_alerts_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_audit_logs: {
        Row: {
          actor_id: string | null
          actor_role: string | null
          assignment_id: string
          created_at: string
          detail: Json
          event: string
          from_state: string | null
          id: number
          idempotency_key: string | null
          to_state: string | null
          version: number | null
        }
        Insert: {
          actor_id?: string | null
          actor_role?: string | null
          assignment_id: string
          created_at?: string
          detail?: Json
          event: string
          from_state?: string | null
          id?: never
          idempotency_key?: string | null
          to_state?: string | null
          version?: number | null
        }
        Update: {
          actor_id?: string | null
          actor_role?: string | null
          assignment_id?: string
          created_at?: string
          detail?: Json
          event?: string
          from_state?: string | null
          id?: never
          idempotency_key?: string | null
          to_state?: string | null
          version?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_audit_logs_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_files: {
        Row: {
          approved_at: string | null
          approved_by_admin_id: string | null
          assignment_id: string
          classification: Database["public"]["Enums"]["assignment_file_classification"]
          created_at: string
          file_stage: Database["public"]["Enums"]["assignment_file_stage"]
          id: string
          mime_type: string
          original_file_name: string | null
          pii_scan_report: Json
          revoked_tutor_ids: string[]
          safe_file_name: string
          sha256_hash: string
          size_bytes: number
          storage_key: string
          uploaded_by_id: string | null
          uploaded_by_role: string
          version_number: number
        }
        Insert: {
          approved_at?: string | null
          approved_by_admin_id?: string | null
          assignment_id: string
          classification: Database["public"]["Enums"]["assignment_file_classification"]
          created_at?: string
          file_stage: Database["public"]["Enums"]["assignment_file_stage"]
          id?: string
          mime_type?: string
          original_file_name?: string | null
          pii_scan_report?: Json
          revoked_tutor_ids?: string[]
          safe_file_name: string
          sha256_hash: string
          size_bytes?: number
          storage_key: string
          uploaded_by_id?: string | null
          uploaded_by_role: string
          version_number?: number
        }
        Update: {
          approved_at?: string | null
          approved_by_admin_id?: string | null
          assignment_id?: string
          classification?: Database["public"]["Enums"]["assignment_file_classification"]
          created_at?: string
          file_stage?: Database["public"]["Enums"]["assignment_file_stage"]
          id?: string
          mime_type?: string
          original_file_name?: string | null
          pii_scan_report?: Json
          revoked_tutor_ids?: string[]
          safe_file_name?: string
          sha256_hash?: string
          size_bytes?: number
          storage_key?: string
          uploaded_by_id?: string | null
          uploaded_by_role?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "assignment_files_approved_by_admin_id_fkey"
            columns: ["approved_by_admin_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_files_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_files_uploaded_by_id_fkey"
            columns: ["uploaded_by_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_financial_events: {
        Row: {
          actor_id: string | null
          actor_role: string
          amount: number | null
          assignment_id: string
          created_at: string
          currency: string | null
          event_type: string
          id: string
          payload: Json
          quote_version: number | null
          reference: string | null
        }
        Insert: {
          actor_id?: string | null
          actor_role: string
          amount?: number | null
          assignment_id: string
          created_at?: string
          currency?: string | null
          event_type: string
          id?: string
          payload?: Json
          quote_version?: number | null
          reference?: string | null
        }
        Update: {
          actor_id?: string | null
          actor_role?: string
          amount?: number | null
          assignment_id?: string
          created_at?: string
          currency?: string | null
          event_type?: string
          id?: string
          payload?: Json
          quote_version?: number | null
          reference?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_financial_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_financial_events_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_financials: {
        Row: {
          assignment_id: string
          currency: string
          gross_margin: number | null
          quote_version: number
          student_price_final: number | null
          tutor_cost_agreed: number | null
          tutor_price_confirmed_at: string | null
          tutor_price_proposed: number | null
          updated_at: string
          ziina_payment_url: string | null
        }
        Insert: {
          assignment_id: string
          currency?: string
          gross_margin?: number | null
          quote_version?: number
          student_price_final?: number | null
          tutor_cost_agreed?: number | null
          tutor_price_confirmed_at?: string | null
          tutor_price_proposed?: number | null
          updated_at?: string
          ziina_payment_url?: string | null
        }
        Update: {
          assignment_id?: string
          currency?: string
          gross_margin?: number | null
          quote_version?: number
          student_price_final?: number | null
          tutor_cost_agreed?: number | null
          tutor_price_confirmed_at?: string | null
          tutor_price_proposed?: number | null
          updated_at?: string
          ziina_payment_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_financials_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: true
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_idempotency_keys: {
        Row: {
          action: string
          assignment_id: string
          created_at: string
          idempotency_key: string
          response: Json
        }
        Insert: {
          action: string
          assignment_id: string
          created_at?: string
          idempotency_key: string
          response: Json
        }
        Update: {
          action?: string
          assignment_id?: string
          created_at?: string
          idempotency_key?: string
          response?: Json
        }
        Relationships: [
          {
            foreignKeyName: "assignment_idempotency_keys_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_messages: {
        Row: {
          assignment_id: string
          auto_answered: boolean
          body: string | null
          created_at: string
          delivered: boolean
          file_id: string | null
          file_name: string | null
          id: string
          moderation: string
          out_wa_message_id: string | null
          reminded_at: string | null
          sender: string
          to_party: string
          wa_message_id: string | null
        }
        Insert: {
          assignment_id: string
          auto_answered?: boolean
          body?: string | null
          created_at?: string
          delivered?: boolean
          file_id?: string | null
          file_name?: string | null
          id?: string
          moderation?: string
          out_wa_message_id?: string | null
          reminded_at?: string | null
          sender: string
          to_party: string
          wa_message_id?: string | null
        }
        Update: {
          assignment_id?: string
          auto_answered?: boolean
          body?: string | null
          created_at?: string
          delivered?: boolean
          file_id?: string | null
          file_name?: string | null
          id?: string
          moderation?: string
          out_wa_message_id?: string | null
          reminded_at?: string | null
          sender?: string
          to_party?: string
          wa_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_messages_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_messages_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "files"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_outbox_messages: {
        Row: {
          assignment_id: string
          business_key: string
          created_at: string
          deadline_version: number
          id: string
          last_error: string | null
          lease_expires_at: string | null
          message_type: string
          payload: Json
          provider_message_id: string | null
          recipient_id: string | null
          recipient_role: string
          retry_count: number
          scheduled_for: string
          status: string
        }
        Insert: {
          assignment_id: string
          business_key: string
          created_at?: string
          deadline_version?: number
          id?: string
          last_error?: string | null
          lease_expires_at?: string | null
          message_type: string
          payload?: Json
          provider_message_id?: string | null
          recipient_id?: string | null
          recipient_role?: string
          retry_count?: number
          scheduled_for?: string
          status?: string
        }
        Update: {
          assignment_id?: string
          business_key?: string
          created_at?: string
          deadline_version?: number
          id?: string
          last_error?: string | null
          lease_expires_at?: string | null
          message_type?: string
          payload?: Json
          provider_message_id?: string | null
          recipient_id?: string | null
          recipient_role?: string
          retry_count?: number
          scheduled_for?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignment_outbox_messages_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_outbox_messages_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_payment_proofs: {
        Row: {
          admin_notes: string | null
          assignment_id: string
          created_at: string
          currency: string
          duplicate_of_proof_id: string | null
          expected_amount: number
          file_id: string
          id: string
          ocr_report: Json
          quote_version: number
          rejection_reason: string | null
          sha256_hash: string
          status: string
          submitted_by_student_id: string | null
          verified_at: string | null
          verified_by_admin_id: string | null
          ziina_reference: string | null
        }
        Insert: {
          admin_notes?: string | null
          assignment_id: string
          created_at?: string
          currency?: string
          duplicate_of_proof_id?: string | null
          expected_amount: number
          file_id: string
          id?: string
          ocr_report?: Json
          quote_version?: number
          rejection_reason?: string | null
          sha256_hash: string
          status?: string
          submitted_by_student_id?: string | null
          verified_at?: string | null
          verified_by_admin_id?: string | null
          ziina_reference?: string | null
        }
        Update: {
          admin_notes?: string | null
          assignment_id?: string
          created_at?: string
          currency?: string
          duplicate_of_proof_id?: string | null
          expected_amount?: number
          file_id?: string
          id?: string
          ocr_report?: Json
          quote_version?: number
          rejection_reason?: string | null
          sha256_hash?: string
          status?: string
          submitted_by_student_id?: string | null
          verified_at?: string | null
          verified_by_admin_id?: string | null
          ziina_reference?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_payment_proofs_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_payment_proofs_duplicate_of_proof_id_fkey"
            columns: ["duplicate_of_proof_id"]
            isOneToOne: false
            referencedRelation: "assignment_payment_proofs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_payment_proofs_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "assignment_files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_payment_proofs_submitted_by_student_id_fkey"
            columns: ["submitted_by_student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_payment_proofs_verified_by_admin_id_fkey"
            columns: ["verified_by_admin_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assignments: {
        Row: {
          a_code: string
          admin_due_alert_at: string | null
          admin_handling_seconds: number
          ai_facts: Json | null
          ai_qa_report: Json | null
          ai_sanitized_brief: string | null
          ai_summary: string | null
          assigned_admin_id: string | null
          buffer_hours_snapshot: number
          candidate_tutor_ids: string[]
          created_at: string
          currency: string
          deadline_version: number
          delivered_at: string | null
          details: string | null
          drive_folder_id: string | null
          due_at: string | null
          exception_state: Database["public"]["Enums"]["assignment_exception_state"]
          first_pass_qa_approved: boolean | null
          id: string
          intake_whatsapp_binding_open: boolean
          kind: Database["public"]["Enums"]["assignment_kind"]
          legacy_migrated: boolean
          lifecycle_state: Database["public"]["Enums"]["assignment_lifecycle_state"]
          offer_expires_at: string | null
          payment_collection_state: Database["public"]["Enums"]["assignment_payment_state"]
          qa_status: Database["public"]["Enums"]["assignment_qa_status"]
          quote_version: number
          ref: number
          sent_to_tutor_at: string | null
          service_type: Database["public"]["Enums"]["assignment_service_type"]
          status: Database["public"]["Enums"]["assignment_status"]
          student_deadline: string | null
          student_id: string
          student_notes: string | null
          student_price_final: number | null
          subject_id: string | null
          title: string
          tutor_checkin_at: string | null
          tutor_deadline: string | null
          tutor_id: string | null
          tutor_payout_state: Database["public"]["Enums"]["assignment_payout_state"]
          tutor_silence_alert_at: string | null
          tutor_wa_message_id: string | null
          updated_at: string
          version: number
          ziina_payment_url: string | null
        }
        Insert: {
          a_code: string
          admin_due_alert_at?: string | null
          admin_handling_seconds?: number
          ai_facts?: Json | null
          ai_qa_report?: Json | null
          ai_sanitized_brief?: string | null
          ai_summary?: string | null
          assigned_admin_id?: string | null
          buffer_hours_snapshot?: number
          candidate_tutor_ids?: string[]
          created_at?: string
          currency?: string
          deadline_version?: number
          delivered_at?: string | null
          details?: string | null
          drive_folder_id?: string | null
          due_at?: string | null
          exception_state?: Database["public"]["Enums"]["assignment_exception_state"]
          first_pass_qa_approved?: boolean | null
          id?: string
          intake_whatsapp_binding_open?: boolean
          kind?: Database["public"]["Enums"]["assignment_kind"]
          legacy_migrated?: boolean
          lifecycle_state?: Database["public"]["Enums"]["assignment_lifecycle_state"]
          offer_expires_at?: string | null
          payment_collection_state?: Database["public"]["Enums"]["assignment_payment_state"]
          qa_status?: Database["public"]["Enums"]["assignment_qa_status"]
          quote_version?: number
          ref?: number
          sent_to_tutor_at?: string | null
          service_type?: Database["public"]["Enums"]["assignment_service_type"]
          status?: Database["public"]["Enums"]["assignment_status"]
          student_deadline?: string | null
          student_id: string
          student_notes?: string | null
          student_price_final?: number | null
          subject_id?: string | null
          title: string
          tutor_checkin_at?: string | null
          tutor_deadline?: string | null
          tutor_id?: string | null
          tutor_payout_state?: Database["public"]["Enums"]["assignment_payout_state"]
          tutor_silence_alert_at?: string | null
          tutor_wa_message_id?: string | null
          updated_at?: string
          version?: number
          ziina_payment_url?: string | null
        }
        Update: {
          a_code?: string
          admin_due_alert_at?: string | null
          admin_handling_seconds?: number
          ai_facts?: Json | null
          ai_qa_report?: Json | null
          ai_sanitized_brief?: string | null
          ai_summary?: string | null
          assigned_admin_id?: string | null
          buffer_hours_snapshot?: number
          candidate_tutor_ids?: string[]
          created_at?: string
          currency?: string
          deadline_version?: number
          delivered_at?: string | null
          details?: string | null
          drive_folder_id?: string | null
          due_at?: string | null
          exception_state?: Database["public"]["Enums"]["assignment_exception_state"]
          first_pass_qa_approved?: boolean | null
          id?: string
          intake_whatsapp_binding_open?: boolean
          kind?: Database["public"]["Enums"]["assignment_kind"]
          legacy_migrated?: boolean
          lifecycle_state?: Database["public"]["Enums"]["assignment_lifecycle_state"]
          offer_expires_at?: string | null
          payment_collection_state?: Database["public"]["Enums"]["assignment_payment_state"]
          qa_status?: Database["public"]["Enums"]["assignment_qa_status"]
          quote_version?: number
          ref?: number
          sent_to_tutor_at?: string | null
          service_type?: Database["public"]["Enums"]["assignment_service_type"]
          status?: Database["public"]["Enums"]["assignment_status"]
          student_deadline?: string | null
          student_id?: string
          student_notes?: string | null
          student_price_final?: number | null
          subject_id?: string | null
          title?: string
          tutor_checkin_at?: string | null
          tutor_deadline?: string | null
          tutor_id?: string | null
          tutor_payout_state?: Database["public"]["Enums"]["assignment_payout_state"]
          tutor_silence_alert_at?: string | null
          tutor_wa_message_id?: string | null
          updated_at?: string
          version?: number
          ziina_payment_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignments_assigned_admin_id_fkey"
            columns: ["assigned_admin_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignments_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      assistant_log: {
        Row: {
          body: string
          consumed_at: string | null
          conversation_key: string
          created_at: string
          id: string
          pending: Json | null
          role: string
        }
        Insert: {
          body: string
          consumed_at?: string | null
          conversation_key?: string
          created_at?: string
          id?: string
          pending?: Json | null
          role: string
        }
        Update: {
          body?: string
          consumed_at?: string | null
          conversation_key?: string
          created_at?: string
          id?: string
          pending?: Json | null
          role?: string
        }
        Relationships: []
      }
      assistant_memory: {
        Row: {
          notes: string
          number: string
          updated_at: string
        }
        Insert: {
          notes?: string
          number: string
          updated_at?: string
        }
        Update: {
          notes?: string
          number?: string
          updated_at?: string
        }
        Relationships: []
      }
      assistant_rules: {
        Row: {
          active: boolean
          contact_number: string | null
          created_at: string
          id: string
          right_example: string | null
          rule: string
          scope: string
          source: string
          updated_at: string
          wrong_example: string | null
        }
        Insert: {
          active?: boolean
          contact_number?: string | null
          created_at?: string
          id?: string
          right_example?: string | null
          rule: string
          scope?: string
          source?: string
          updated_at?: string
          wrong_example?: string | null
        }
        Update: {
          active?: boolean
          contact_number?: string | null
          created_at?: string
          id?: string
          right_example?: string | null
          rule?: string
          scope?: string
          source?: string
          updated_at?: string
          wrong_example?: string | null
        }
        Relationships: []
      }
      assistant_state: {
        Row: {
          key: string
          updated_at: string
          value: string | null
        }
        Insert: {
          key: string
          updated_at?: string
          value?: string | null
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string | null
        }
        Relationships: []
      }
      chat_mode_log: {
        Row: {
          at: string
          detail: string | null
          event: string
          id: number
          line: string
          number: string
        }
        Insert: {
          at?: string
          detail?: string | null
          event: string
          id?: never
          line: string
          number: string
        }
        Update: {
          at?: string
          detail?: string | null
          event?: string
          id?: never
          line?: string
          number?: string
        }
        Relationships: []
      }
      chat_modes: {
        Row: {
          human_until: string | null
          line: string
          number: string
          reminded_at: string | null
          updated_at: string
          waiting_since: string | null
        }
        Insert: {
          human_until?: string | null
          line: string
          number: string
          reminded_at?: string | null
          updated_at?: string
          waiting_since?: string | null
        }
        Update: {
          human_until?: string | null
          line?: string
          number?: string
          reminded_at?: string | null
          updated_at?: string
          waiting_since?: string | null
        }
        Relationships: []
      }
      exams: {
        Row: {
          created_at: string
          exam_date: string
          id: string
          kind: string
          reminded_1d_at: string | null
          reminded_3d_at: string | null
          reminded_7d_at: string | null
          student_id: string
          subject_id: string
          title: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          exam_date: string
          id?: string
          kind: string
          reminded_1d_at?: string | null
          reminded_3d_at?: string | null
          reminded_7d_at?: string | null
          student_id: string
          subject_id: string
          title?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          exam_date?: string
          id?: string
          kind?: string
          reminded_1d_at?: string | null
          reminded_3d_at?: string | null
          reminded_7d_at?: string | null
          student_id?: string
          subject_id?: string
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "exams_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exams_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      files: {
        Row: {
          assignment_id: string | null
          created_at: string
          from_tutor: boolean
          id: string
          mime_type: string
          original_name: string
          session_id: string | null
          size: number
          storage_path: string
          student_id: string
          subject_id: string | null
          updated_at: string
          uploaded_at: string
        }
        Insert: {
          assignment_id?: string | null
          created_at?: string
          from_tutor?: boolean
          id?: string
          mime_type: string
          original_name: string
          session_id?: string | null
          size: number
          storage_path: string
          student_id: string
          subject_id?: string | null
          updated_at?: string
          uploaded_at?: string
        }
        Update: {
          assignment_id?: string | null
          created_at?: string
          from_tutor?: boolean
          id?: string
          mime_type?: string
          original_name?: string
          session_id?: string | null
          size?: number
          storage_path?: string
          student_id?: string
          subject_id?: string | null
          updated_at?: string
          uploaded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "files_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "files_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "files_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "files_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      follow_ups: {
        Row: {
          created_at: string
          done: boolean
          due_at: string
          id: string
          lead_id: string | null
          note: string
          student_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          done?: boolean
          due_at: string
          id?: string
          lead_id?: string | null
          note: string
          student_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          done?: boolean
          due_at?: string
          id?: string
          lead_id?: string | null
          note?: string
          student_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "follow_ups_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "follow_ups_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      icp_outreach_queue: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          consent_marketing: boolean
          consent_recorded_at: string | null
          created_at: string
          dm_text: string
          email_text: string
          id: string
          last_error: string | null
          outreach_state: string
          prospect_id: string
          provider_message_id: string | null
          recipient_email: string | null
          subject: string
          updated_at: string
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          consent_marketing?: boolean
          consent_recorded_at?: string | null
          created_at?: string
          dm_text: string
          email_text: string
          id?: string
          last_error?: string | null
          outreach_state?: string
          prospect_id: string
          provider_message_id?: string | null
          recipient_email?: string | null
          subject: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          consent_marketing?: boolean
          consent_recorded_at?: string | null
          created_at?: string
          dm_text?: string
          email_text?: string
          id?: string
          last_error?: string | null
          outreach_state?: string
          prospect_id?: string
          provider_message_id?: string | null
          recipient_email?: string | null
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "icp_outreach_queue_prospect_id_fkey"
            columns: ["prospect_id"]
            isOneToOne: true
            referencedRelation: "icp_prospects"
            referencedColumns: ["id"]
          },
        ]
      }
      icp_prospects: {
        Row: {
          created_at: string
          detected_pain_points: Json
          discipline_category: string
          full_name: string
          generated_hook: string
          icp_score: number
          id: string
          social_url: string
          study_stage: string
          tier: string
          university: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          detected_pain_points?: Json
          discipline_category: string
          full_name: string
          generated_hook: string
          icp_score: number
          id?: string
          social_url: string
          study_stage: string
          tier: string
          university?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          detected_pain_points?: Json
          discipline_category?: string
          full_name?: string
          generated_hook?: string
          icp_score?: number
          id?: string
          social_url?: string
          study_stage?: string
          tier?: string
          university?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      leads: {
        Row: {
          assigned_to: string | null
          country: string | null
          created_at: string
          email: string | null
          id: string
          message: string | null
          name: string
          notes: string | null
          phone: string | null
          source: string
          status: Database["public"]["Enums"]["lead_status"]
          subject: string | null
          updated_at: string
        }
        Insert: {
          assigned_to?: string | null
          country?: string | null
          created_at?: string
          email?: string | null
          id?: string
          message?: string | null
          name: string
          notes?: string | null
          phone?: string | null
          source?: string
          status?: Database["public"]["Enums"]["lead_status"]
          subject?: string | null
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          country?: string | null
          created_at?: string
          email?: string | null
          id?: string
          message?: string | null
          name?: string
          notes?: string | null
          phone?: string | null
          source?: string
          status?: Database["public"]["Enums"]["lead_status"]
          subject?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      message_reviews: {
        Row: {
          ai_report: Json | null
          created_at: string
          drive_id: string | null
          message_id: string
          mime_type: string | null
          original: string | null
          reason: string | null
          reviewed_at: string | null
          size: number | null
        }
        Insert: {
          ai_report?: Json | null
          created_at?: string
          drive_id?: string | null
          message_id: string
          mime_type?: string | null
          original?: string | null
          reason?: string | null
          reviewed_at?: string | null
          size?: number | null
        }
        Update: {
          ai_report?: Json | null
          created_at?: string
          drive_id?: string | null
          message_id?: string
          mime_type?: string | null
          original?: string | null
          reason?: string | null
          reviewed_at?: string | null
          size?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "message_reviews_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: true
            referencedRelation: "assignment_messages"
            referencedColumns: ["id"]
          },
        ]
      }
      meta_capi_events: {
        Row: {
          action_source: string
          attempts: number
          created_at: string
          currency: string | null
          error_message: string | null
          event_id: string
          event_name: string
          id: string
          payload: Json
          pixel_id: string
          response_code: number | null
          sent_at: string | null
          session_id: string | null
          status: string
          student_id: string | null
          value: number | null
        }
        Insert: {
          action_source?: string
          attempts?: number
          created_at?: string
          currency?: string | null
          error_message?: string | null
          event_id: string
          event_name: string
          id?: string
          payload?: Json
          pixel_id?: string
          response_code?: number | null
          sent_at?: string | null
          session_id?: string | null
          status?: string
          student_id?: string | null
          value?: number | null
        }
        Update: {
          action_source?: string
          attempts?: number
          created_at?: string
          currency?: string | null
          error_message?: string | null
          event_id?: string
          event_name?: string
          id?: string
          payload?: Json
          pixel_id?: string
          response_code?: number | null
          sent_at?: string | null
          session_id?: string | null
          status?: string
          student_id?: string | null
          value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "meta_capi_events_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meta_capi_events_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          created_at: string
          currency: string
          id: string
          package: string
          paid_at: string | null
          session_id: string | null
          status: Database["public"]["Enums"]["payment_status"]
          student_id: string
          updated_at: string
        }
        Insert: {
          amount: number
          created_at?: string
          currency?: string
          id?: string
          package: string
          paid_at?: string | null
          session_id?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          student_id: string
          updated_at?: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          id?: string
          package?: string
          paid_at?: string | null
          session_id?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          student_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      academy_messages: {
        Row: {
          author: string
          body: string | null
          created_at: string
          direction: string
          id: string
          kind: string
          number: string
          wa_message_id: string | null
        }
        Insert: {
          author: string
          body?: string | null
          created_at?: string
          direction: string
          id?: string
          kind?: string
          number: string
          wa_message_id?: string | null
        }
        Update: {
          author?: string
          body?: string | null
          created_at?: string
          direction?: string
          id?: string
          kind?: string
          number?: string
          wa_message_id?: string | null
        }
        Relationships: []
      }
      academy_threads: {
        Row: {
          human_until: string | null
          last_in_at: string | null
          lead_id: string | null
          name: string | null
          number: string
          profile_id: string | null
          updated_at: string
        }
        Insert: {
          human_until?: string | null
          last_in_at?: string | null
          lead_id?: string | null
          name?: string | null
          number: string
          profile_id?: string | null
          updated_at?: string
        }
        Update: {
          human_until?: string | null
          last_in_at?: string | null
          lead_id?: string | null
          name?: string | null
          number?: string
          profile_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "academy_threads_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "academy_threads_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          admin_role: string | null
          analytics_opt_out: boolean
          churn_nudged_at: string | null
          country: string | null
          created_at: string
          email: string | null
          free_session_credits: number
          full_name: string | null
          id: string
          last_active_at: string | null
          major: string | null
          phone: string | null
          referral_code: string | null
          referred_by_id: string | null
          role: Database["public"]["Enums"]["app_role"]
          signup_source: string
          timezone: string | null
          university: string | null
          updated_at: string
          wa_link_code: string | null
          wa_link_code_at: string | null
          wa_user_id: string | null
        }
        Insert: {
          admin_role?: string | null
          analytics_opt_out?: boolean
          churn_nudged_at?: string | null
          country?: string | null
          created_at?: string
          email?: string | null
          free_session_credits?: number
          full_name?: string | null
          id: string
          last_active_at?: string | null
          major?: string | null
          phone?: string | null
          referral_code?: string | null
          referred_by_id?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          signup_source?: string
          timezone?: string | null
          university?: string | null
          updated_at?: string
          wa_link_code?: string | null
          wa_link_code_at?: string | null
          wa_user_id?: string | null
        }
        Update: {
          admin_role?: string | null
          analytics_opt_out?: boolean
          churn_nudged_at?: string | null
          country?: string | null
          created_at?: string
          email?: string | null
          free_session_credits?: number
          full_name?: string | null
          id?: string
          last_active_at?: string | null
          major?: string | null
          phone?: string | null
          referral_code?: string | null
          referred_by_id?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          signup_source?: string
          timezone?: string | null
          university?: string | null
          updated_at?: string
          wa_link_code?: string | null
          wa_link_code_at?: string | null
          wa_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_referred_by_id_fkey"
            columns: ["referred_by_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      push_tokens: {
        Row: {
          created_at: string
          lang: string
          platform: string
          token: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          lang?: string
          platform: string
          token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          lang?: string
          platform?: string
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      referrals: {
        Row: {
          created_at: string
          id: string
          referee_id: string
          referee_phone_digits: string | null
          referrer_id: string
          rewarded_at: string | null
          rewarded_session_id: string | null
          status: string
        }
        Insert: {
          created_at?: string
          id?: string
          referee_id: string
          referee_phone_digits?: string | null
          referrer_id: string
          rewarded_at?: string | null
          rewarded_session_id?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          referee_id?: string
          referee_phone_digits?: string | null
          referrer_id?: string
          rewarded_at?: string | null
          rewarded_session_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "referrals_referee_id_fkey"
            columns: ["referee_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_referrer_id_fkey"
            columns: ["referrer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referrals_rewarded_session_id_fkey"
            columns: ["rewarded_session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      session_ad_attribution: {
        Row: {
          bound_at: string
          click_id: string
          session_id: string
          student_id: string
        }
        Insert: {
          bound_at?: string
          click_id: string
          session_id: string
          student_id: string
        }
        Update: {
          bound_at?: string
          click_id?: string
          session_id?: string
          student_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_ad_attribution_click_id_fkey"
            columns: ["click_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_ad_clicks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_ad_attribution_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: true
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_ad_attribution_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      session_audit_logs: {
        Row: {
          actor_id: string | null
          created_at: string
          detail: Json
          event: string
          from_state: string | null
          id: number
          revision: number | null
          session_id: string
          to_state: string | null
          zoom_meeting_id: string | null
          zoom_status: string | null
        }
        Insert: {
          actor_id?: string | null
          created_at?: string
          detail?: Json
          event: string
          from_state?: string | null
          id?: never
          revision?: number | null
          session_id: string
          to_state?: string | null
          zoom_meeting_id?: string | null
          zoom_status?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          detail?: Json
          event?: string
          from_state?: string | null
          id?: never
          revision?: number | null
          session_id?: string
          to_state?: string | null
          zoom_meeting_id?: string | null
          zoom_status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "session_audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_audit_logs_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      session_coordination: {
        Row: {
          expected_party: string
          proposed_at: string
          revision: number
          rounds: number
          session_id: string
          state: string
          student_consented: boolean
          student_id: string
          tutor_id: string
          updated_at: string
        }
        Insert: {
          expected_party: string
          proposed_at: string
          revision?: number
          rounds?: number
          session_id: string
          state?: string
          student_consented?: boolean
          student_id: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          expected_party?: string
          proposed_at?: string
          revision?: number
          rounds?: number
          session_id?: string
          state?: string
          student_consented?: boolean
          student_id?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_coordination_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: true
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_coordination_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_coordination_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      session_coordination_events: {
        Row: {
          actor: string | null
          created_at: string
          id: number
          kind: string
          payload: Json
          revision: number
          session_id: string
        }
        Insert: {
          actor?: string | null
          created_at?: string
          id?: never
          kind: string
          payload?: Json
          revision: number
          session_id: string
        }
        Update: {
          actor?: string | null
          created_at?: string
          id?: never
          kind?: string
          payload?: Json
          revision?: number
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_coordination_events_actor_fkey"
            columns: ["actor"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_coordination_events_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      session_coordination_jobs: {
        Row: {
          claimed_at: string | null
          created_at: string
          delivery_state: string
          email_sent_at: string | null
          error: string | null
          id: string
          kind: string
          retry_after: string | null
          revision: number
          sender_phone_id: string | null
          session_id: string
          status: string
          wa_message_id: string | null
          whatsapp_error: string | null
        }
        Insert: {
          claimed_at?: string | null
          created_at?: string
          delivery_state?: string
          email_sent_at?: string | null
          error?: string | null
          id?: string
          kind: string
          retry_after?: string | null
          revision: number
          sender_phone_id?: string | null
          session_id: string
          status?: string
          wa_message_id?: string | null
          whatsapp_error?: string | null
        }
        Update: {
          claimed_at?: string | null
          created_at?: string
          delivery_state?: string
          email_sent_at?: string | null
          error?: string | null
          id?: string
          kind?: string
          retry_after?: string | null
          revision?: number
          sender_phone_id?: string | null
          session_id?: string
          status?: string
          wa_message_id?: string | null
          whatsapp_error?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "session_coordination_jobs_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      session_events: {
        Row: {
          at: string
          dedupe_key: string
          detail: Json | null
          id: number
          kind: string
          meeting_id: string | null
          participant: string | null
          received_at: string
          role: string | null
          session_id: string
        }
        Insert: {
          at: string
          dedupe_key: string
          detail?: Json | null
          id?: never
          kind: string
          meeting_id?: string | null
          participant?: string | null
          received_at?: string
          role?: string | null
          session_id: string
        }
        Update: {
          at?: string
          dedupe_key?: string
          detail?: Json | null
          id?: never
          kind?: string
          meeting_id?: string | null
          participant?: string | null
          received_at?: string
          role?: string | null
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_events_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      session_files: {
        Row: {
          created_at: string
          file_id: string
          session_id: string
        }
        Insert: {
          created_at?: string
          file_id: string
          session_id: string
        }
        Update: {
          created_at?: string
          file_id?: string
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "session_files_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_files_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      session_incidents: {
        Row: {
          admin_alerted_at: string | null
          created_at: string
          due_at: string | null
          id: number
          kind: string
          resolution: string | null
          resolved_at: string | null
          session_id: string
          status: string
          step: string
          who: string | null
        }
        Insert: {
          admin_alerted_at?: string | null
          created_at?: string
          due_at?: string | null
          id?: never
          kind: string
          resolution?: string | null
          resolved_at?: string | null
          session_id: string
          status?: string
          step: string
          who?: string | null
        }
        Update: {
          admin_alerted_at?: string | null
          created_at?: string
          due_at?: string | null
          id?: never
          kind?: string
          resolution?: string | null
          resolved_at?: string | null
          session_id?: string
          status?: string
          step?: string
          who?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "session_incidents_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      session_meetings: {
        Row: {
          created_at: string
          ended_at: string | null
          join_url: string | null
          meeting_id: string
          part: number
          passcode: string | null
          recording_alerted_at: string | null
          recording_url: string | null
          session_id: string
          started_at: string | null
          student_join_url: string | null
          student_registrant_id: string | null
          tutor_join_url: string | null
          tutor_registrant_id: string | null
        }
        Insert: {
          created_at?: string
          ended_at?: string | null
          join_url?: string | null
          meeting_id: string
          part: number
          passcode?: string | null
          recording_alerted_at?: string | null
          recording_url?: string | null
          session_id: string
          started_at?: string | null
          student_join_url?: string | null
          student_registrant_id?: string | null
          tutor_join_url?: string | null
          tutor_registrant_id?: string | null
        }
        Update: {
          created_at?: string
          ended_at?: string | null
          join_url?: string | null
          meeting_id?: string
          part?: number
          passcode?: string | null
          recording_alerted_at?: string | null
          recording_url?: string | null
          session_id?: string
          started_at?: string | null
          student_join_url?: string | null
          student_registrant_id?: string | null
          tutor_join_url?: string | null
          tutor_registrant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "session_meetings_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      session_relays: {
        Row: {
          answer: string | null
          answered_at: string | null
          created_at: string
          id: string
          question: string
          session_id: string
          student_id: string
          tutor_id: string
          wa_message_id: string | null
        }
        Insert: {
          answer?: string | null
          answered_at?: string | null
          created_at?: string
          id?: string
          question: string
          session_id: string
          student_id: string
          tutor_id: string
          wa_message_id?: string | null
        }
        Update: {
          answer?: string | null
          answered_at?: string | null
          created_at?: string
          id?: string
          question?: string
          session_id?: string
          student_id?: string
          tutor_id?: string
          wa_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "session_relays_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_relays_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_relays_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      session_tutor_notifications: {
        Row: {
          created_at: string
          error: string | null
          files_count: number
          fingerprint: string
          folder_ready: boolean
          folder_url: string | null
          id: string
          session_id: string
          status: string
          tutor_id: string
          updated_at: string
          wa_message_id: string | null
        }
        Insert: {
          created_at?: string
          error?: string | null
          files_count?: number
          fingerprint: string
          folder_ready?: boolean
          folder_url?: string | null
          id?: string
          session_id: string
          status?: string
          tutor_id: string
          updated_at?: string
          wa_message_id?: string | null
        }
        Update: {
          created_at?: string
          error?: string | null
          files_count?: number
          fingerprint?: string
          folder_ready?: boolean
          folder_url?: string | null
          id?: string
          session_id?: string
          status?: string
          tutor_id?: string
          updated_at?: string
          wa_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "session_tutor_notifications_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "session_tutor_notifications_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sessions: {
        Row: {
          admin_approval_revision: number | null
          admin_approval_status: string
          admin_approved_at: string | null
          admin_approved_by: string | null
          ai_brief: Json | null
          attended_seconds: number | null
          candidate_tutor_ids: string[]
          confirmation_claimed_at: string | null
          created_at: string
          duration: number
          finished_at: string | null
          id: string
          is_test: boolean
          lifecycle_state: string
          links_dispatched_at: string | null
          makeup_flag: boolean
          notes: string | null
          notes_asked_at: string | null
          notes_drive_id: string | null
          notes_emailed_at: string | null
          notes_received_at: string | null
          notes_requested_at: string | null
          notes_sent_upto: number
          notes_wa_sent_at: string | null
          offer_expires_at: string | null
          offer_nudge_at: string | null
          offer_nudge_sent_at: string | null
          offer_sla_label: string | null
          overrun_alerted_at: string | null
          paid_at: string | null
          payment_amount: number | null
          payment_currency: string | null
          payment_link_sent_at: string | null
          payment_proof_at: string | null
          payment_proof_drive_id: string | null
          payment_state: string
          payment_url: string | null
          payment_verified_by: string | null
          readiness_reminder_sent_at: string | null
          recording_ready_at: string | null
          recording_reminder_sent_at: string | null
          recording_url: string | null
          recording_wa_sent_at: string | null
          ref: number
          reminder_sent_at: string | null
          replacement_links: number
          replacing_at: string | null
          request_alerted_at: string | null
          request_note: string | null
          review_choice: string | null
          review_reason: string | null
          reviewed_at: string | null
          schedule_state: string
          starts_at: string
          status: Database["public"]["Enums"]["session_status"]
          student_id: string
          student_join_url: string | null
          student_joined_at: string | null
          student_timezone: string | null
          subject_id: string | null
          tutor_id: string | null
          tutor_join_url: string | null
          tutor_joined_at: string | null
          tutor_zoom_link: string | null
          updated_at: string
          watchdog_alerted_at: string | null
          zoom_link: string | null
          zoom_meeting_id: string | null
          zoom_passcode: string | null
        }
        Insert: {
          admin_approval_revision?: number | null
          admin_approval_status?: string
          admin_approved_at?: string | null
          admin_approved_by?: string | null
          ai_brief?: Json | null
          attended_seconds?: number | null
          candidate_tutor_ids?: string[]
          confirmation_claimed_at?: string | null
          created_at?: string
          duration?: number
          finished_at?: string | null
          id?: string
          is_test?: boolean
          lifecycle_state?: string
          links_dispatched_at?: string | null
          makeup_flag?: boolean
          notes?: string | null
          notes_asked_at?: string | null
          notes_drive_id?: string | null
          notes_emailed_at?: string | null
          notes_received_at?: string | null
          notes_requested_at?: string | null
          notes_sent_upto?: number
          notes_wa_sent_at?: string | null
          offer_expires_at?: string | null
          offer_nudge_at?: string | null
          offer_nudge_sent_at?: string | null
          offer_sla_label?: string | null
          overrun_alerted_at?: string | null
          paid_at?: string | null
          payment_amount?: number | null
          payment_currency?: string | null
          payment_link_sent_at?: string | null
          payment_proof_at?: string | null
          payment_proof_drive_id?: string | null
          payment_state?: string
          payment_url?: string | null
          payment_verified_by?: string | null
          readiness_reminder_sent_at?: string | null
          recording_ready_at?: string | null
          recording_reminder_sent_at?: string | null
          recording_url?: string | null
          recording_wa_sent_at?: string | null
          ref?: number
          reminder_sent_at?: string | null
          replacement_links?: number
          replacing_at?: string | null
          request_alerted_at?: string | null
          request_note?: string | null
          review_choice?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          schedule_state?: string
          starts_at: string
          status?: Database["public"]["Enums"]["session_status"]
          student_id: string
          student_join_url?: string | null
          student_joined_at?: string | null
          student_timezone?: string | null
          subject_id?: string | null
          tutor_id?: string | null
          tutor_join_url?: string | null
          tutor_joined_at?: string | null
          tutor_zoom_link?: string | null
          updated_at?: string
          watchdog_alerted_at?: string | null
          zoom_link?: string | null
          zoom_meeting_id?: string | null
          zoom_passcode?: string | null
        }
        Update: {
          admin_approval_revision?: number | null
          admin_approval_status?: string
          admin_approved_at?: string | null
          admin_approved_by?: string | null
          ai_brief?: Json | null
          attended_seconds?: number | null
          candidate_tutor_ids?: string[]
          confirmation_claimed_at?: string | null
          created_at?: string
          duration?: number
          finished_at?: string | null
          id?: string
          is_test?: boolean
          lifecycle_state?: string
          links_dispatched_at?: string | null
          makeup_flag?: boolean
          notes?: string | null
          notes_asked_at?: string | null
          notes_drive_id?: string | null
          notes_emailed_at?: string | null
          notes_received_at?: string | null
          notes_requested_at?: string | null
          notes_sent_upto?: number
          notes_wa_sent_at?: string | null
          offer_expires_at?: string | null
          offer_nudge_at?: string | null
          offer_nudge_sent_at?: string | null
          offer_sla_label?: string | null
          overrun_alerted_at?: string | null
          paid_at?: string | null
          payment_amount?: number | null
          payment_currency?: string | null
          payment_link_sent_at?: string | null
          payment_proof_at?: string | null
          payment_proof_drive_id?: string | null
          payment_state?: string
          payment_url?: string | null
          payment_verified_by?: string | null
          readiness_reminder_sent_at?: string | null
          recording_ready_at?: string | null
          recording_reminder_sent_at?: string | null
          recording_url?: string | null
          recording_wa_sent_at?: string | null
          ref?: number
          reminder_sent_at?: string | null
          replacement_links?: number
          replacing_at?: string | null
          request_alerted_at?: string | null
          request_note?: string | null
          review_choice?: string | null
          review_reason?: string | null
          reviewed_at?: string | null
          schedule_state?: string
          starts_at?: string
          status?: Database["public"]["Enums"]["session_status"]
          student_id?: string
          student_join_url?: string | null
          student_joined_at?: string | null
          student_timezone?: string | null
          subject_id?: string | null
          tutor_id?: string | null
          tutor_join_url?: string | null
          tutor_joined_at?: string | null
          tutor_zoom_link?: string | null
          updated_at?: string
          watchdog_alerted_at?: string | null
          zoom_link?: string | null
          zoom_meeting_id?: string | null
          zoom_passcode?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sessions_admin_approved_by_fkey"
            columns: ["admin_approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_payment_verified_by_fkey"
            columns: ["payment_verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sessions_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      share_links: {
        Row: {
          created_at: string
          created_by: string | null
          expires_at: string
          payload: Json
          session_id: string
          token: string
          tutor_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          expires_at?: string
          payload: Json
          session_id: string
          token?: string
          tutor_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          expires_at?: string
          payload?: Json
          session_id?: string
          token?: string
          tutor_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "share_links_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "share_links_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "share_links_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_invites: {
        Row: {
          accepted_at: string | null
          admin_role: string | null
          created_at: string
          email: string
          id: string
          invited_by: string | null
          role: Database["public"]["Enums"]["app_role"]
          updated_at: string
        }
        Insert: {
          accepted_at?: string | null
          admin_role?: string | null
          created_at?: string
          email: string
          id?: string
          invited_by?: string | null
          role: Database["public"]["Enums"]["app_role"]
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          admin_role?: string | null
          created_at?: string
          email?: string
          id?: string
          invited_by?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "staff_invites_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      subjects: {
        Row: {
          course_code: string | null
          created_at: string
          id: string
          student_id: string
          title: string
          university: string | null
          updated_at: string
        }
        Insert: {
          course_code?: string | null
          created_at?: string
          id?: string
          student_id: string
          title: string
          university?: string | null
          updated_at?: string
        }
        Update: {
          course_code?: string | null
          created_at?: string
          id?: string
          student_id?: string
          title?: string
          university?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subjects_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_drive_folders: {
        Row: {
          created_at: string
          deleted_at: string | null
          folder_id: string
          id: string
          session_id: string | null
          tutor_id: string | null
          wa_message_id: string | null
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          folder_id: string
          id?: string
          session_id?: string | null
          tutor_id?: string | null
          wa_message_id?: string | null
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          folder_id?: string
          id?: string
          session_id?: string | null
          tutor_id?: string | null
          wa_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tutor_drive_folders_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_drive_folders_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_memory: {
        Row: {
          approved: string | null
          approved_at: string | null
          approved_by: string | null
          draft: string
          tutor_id: string
          updated_at: string
        }
        Insert: {
          approved?: string | null
          approved_at?: string | null
          approved_by?: string | null
          draft?: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          approved?: string | null
          approved_at?: string | null
          approved_by?: string | null
          draft?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_memory_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_memory_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_payouts: {
        Row: {
          amount: number
          assignment_id: string
          authorized_at: string | null
          authorized_by: string | null
          created_at: string
          currency: string
          external_transfer_reference: string | null
          id: string
          paid_at: string | null
          status: string
          tutor_id: string
          updated_at: string
        }
        Insert: {
          amount: number
          assignment_id: string
          authorized_at?: string | null
          authorized_by?: string | null
          created_at?: string
          currency?: string
          external_transfer_reference?: string | null
          id?: string
          paid_at?: string | null
          status?: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          amount?: number
          assignment_id?: string
          authorized_at?: string | null
          authorized_by?: string | null
          created_at?: string
          currency?: string
          external_transfer_reference?: string | null
          id?: string
          paid_at?: string | null
          status?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_payouts_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: true
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_payouts_authorized_by_fkey"
            columns: ["authorized_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_payouts_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      tutor_students: {
        Row: {
          created_at: string
          id: string
          student_id: string
          tutor_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          student_id: string
          tutor_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          student_id?: string
          tutor_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tutor_students_student_id_fkey"
            columns: ["student_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tutor_students_tutor_id_fkey"
            columns: ["tutor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      wa_message_status: {
        Row: {
          alerted_at: string | null
          created_at: string
          detail: string | null
          error: string | null
          error_code: number | null
          kind: string
          status: string
          to_number: string | null
          updated_at: string
          wa_message_id: string
        }
        Insert: {
          alerted_at?: string | null
          created_at?: string
          detail?: string | null
          error?: string | null
          error_code?: number | null
          kind: string
          status?: string
          to_number?: string | null
          updated_at?: string
          wa_message_id: string
        }
        Update: {
          alerted_at?: string | null
          created_at?: string
          detail?: string | null
          error?: string | null
          error_code?: number | null
          kind?: string
          status?: string
          to_number?: string | null
          updated_at?: string
          wa_message_id?: string
        }
        Relationships: []
      }
      wa_questions: {
        Row: {
          answer: string | null
          answered_at: string | null
          assignment_id: string | null
          created_at: string
          expires_at: string
          id: string
          kind: string
          last_press_at: string | null
          party: string
          ref: Json
          send_error: string | null
          sent_via: string | null
          session_id: string | null
          to_number: string
          wa_message_id: string | null
        }
        Insert: {
          answer?: string | null
          answered_at?: string | null
          assignment_id?: string | null
          created_at?: string
          expires_at: string
          id: string
          kind: string
          last_press_at?: string | null
          party: string
          ref?: Json
          send_error?: string | null
          sent_via?: string | null
          session_id?: string | null
          to_number: string
          wa_message_id?: string | null
        }
        Update: {
          answer?: string | null
          answered_at?: string | null
          assignment_id?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          kind?: string
          last_press_at?: string | null
          party?: string
          ref?: Json
          send_error?: string | null
          sent_via?: string | null
          session_id?: string | null
          to_number?: string
          wa_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "wa_questions_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wa_questions_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_ad_clicks: {
        Row: {
          click_hash: string
          contact_hash: string
          ctwa_clid: string | null
          id: string
          message_at: string
          phone_number_id: string
          received_at: string
          wa_message_id: string
          waba_id: string
        }
        Insert: {
          click_hash: string
          contact_hash: string
          ctwa_clid?: string | null
          id?: string
          message_at: string
          phone_number_id: string
          received_at?: string
          wa_message_id: string
          waba_id: string
        }
        Update: {
          click_hash?: string
          contact_hash?: string
          ctwa_clid?: string | null
          id?: string
          message_at?: string
          phone_number_id?: string
          received_at?: string
          wa_message_id?: string
          waba_id?: string
        }
        Relationships: []
      }
      whatsapp_capture_health: {
        Row: {
          last_inbound_at: string
          last_referral_at: string | null
          observed_waba_id: string | null
          phone_number_id: string
        }
        Insert: {
          last_inbound_at: string
          last_referral_at?: string | null
          observed_waba_id?: string | null
          phone_number_id: string
        }
        Update: {
          last_inbound_at?: string
          last_referral_at?: string | null
          observed_waba_id?: string | null
          phone_number_id?: string
        }
        Relationships: []
      }
      whatsapp_conversion_audit: {
        Row: {
          action: string
          actor_id: string
          created_at: string
          event_id: string | null
          id: string
        }
        Insert: {
          action: string
          actor_id: string
          created_at?: string
          event_id?: string | null
          id?: string
        }
        Update: {
          action?: string
          actor_id?: string
          created_at?: string
          event_id?: string | null
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_conversion_audit_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_conversion_checks: {
        Row: {
          checked_at: string
          dataset_linked: boolean
          error_codes: number[]
          id: boolean
          permissions_valid: boolean
          phone_valid: boolean
          token_digest: string
          token_valid: boolean
        }
        Insert: {
          checked_at: string
          dataset_linked: boolean
          error_codes?: number[]
          id?: boolean
          permissions_valid: boolean
          phone_valid: boolean
          token_digest: string
          token_valid: boolean
        }
        Update: {
          checked_at?: string
          dataset_linked?: boolean
          error_codes?: number[]
          id?: boolean
          permissions_valid?: boolean
          phone_valid?: boolean
          token_digest?: string
          token_valid?: boolean
        }
        Relationships: []
      }
      whatsapp_conversion_settings: {
        Row: {
          dataset_id: string
          enabled: boolean
          id: boolean
          verification_event_id: string | null
          verification_seen_at: string | null
          verification_seen_by: string | null
          verification_test_code: string | null
          waba_id: string
        }
        Insert: {
          dataset_id?: string
          enabled?: boolean
          id?: boolean
          verification_event_id?: string | null
          verification_seen_at?: string | null
          verification_seen_by?: string | null
          verification_test_code?: string | null
          waba_id?: string
        }
        Update: {
          dataset_id?: string
          enabled?: boolean
          id?: boolean
          verification_event_id?: string | null
          verification_seen_at?: string | null
          verification_seen_by?: string | null
          verification_test_code?: string | null
          waba_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_conversion_settings_verification_event_id_fkey"
            columns: ["verification_event_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_purchase_outbox"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_conversion_settings_verification_seen_by_fkey"
            columns: ["verification_seen_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_conversion_suppressions: {
        Row: {
          contact_hash: string
        }
        Insert: {
          contact_hash: string
        }
        Update: {
          contact_hash?: string
        }
        Relationships: []
      }
      whatsapp_delivery_receipts: {
        Row: {
          created_at: string
          error_code: number | null
          error_text: string | null
          event_at: string
          phone_number_id: string | null
          recipient_number: string | null
          status: string
          wa_message_id: string
        }
        Insert: {
          created_at?: string
          error_code?: number | null
          error_text?: string | null
          event_at: string
          phone_number_id?: string | null
          recipient_number?: string | null
          status: string
          wa_message_id: string
        }
        Update: {
          created_at?: string
          error_code?: number | null
          error_text?: string | null
          event_at?: string
          phone_number_id?: string | null
          recipient_number?: string | null
          status?: string
          wa_message_id?: string
        }
        Relationships: []
      }
      whatsapp_first_paid: {
        Row: {
          amount: number
          confirmed_at: string
          contact_key: string
          currency: string
          payment_id: string | null
          session_id: string | null
          student_id: string
        }
        Insert: {
          amount: number
          confirmed_at: string
          contact_key: string
          currency: string
          payment_id?: string | null
          session_id?: string | null
          student_id: string
        }
        Update: {
          amount?: number
          confirmed_at?: string
          contact_key?: string
          currency?: string
          payment_id?: string | null
          session_id?: string | null
          student_id?: string
        }
        Relationships: []
      }
      whatsapp_inbox: {
        Row: {
          body: string | null
          file_id: string | null
          from_number: string
          id: string
          kind: string
          matched: boolean
          phone_number_id: string | null
          profile_id: string | null
          received_at: string
          session_id: string | null
          wa_message_id: string | null
        }
        Insert: {
          body?: string | null
          file_id?: string | null
          from_number: string
          id?: string
          kind: string
          matched?: boolean
          phone_number_id?: string | null
          profile_id?: string | null
          received_at?: string
          session_id?: string | null
          wa_message_id?: string | null
        }
        Update: {
          body?: string | null
          file_id?: string | null
          from_number?: string
          id?: string
          kind?: string
          matched?: boolean
          phone_number_id?: string | null
          profile_id?: string | null
          received_at?: string
          session_id?: string | null
          wa_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_inbox_file_id_fkey"
            columns: ["file_id"]
            isOneToOne: false
            referencedRelation: "files"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_inbox_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_inbox_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_outbox: {
        Row: {
          author: string
          body: string | null
          created_at: string
          id: string
          kind: string
          to_number: string
          wa_message_id: string | null
        }
        Insert: {
          author?: string
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          to_number: string
          wa_message_id?: string | null
        }
        Update: {
          author?: string
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          to_number?: string
          wa_message_id?: string | null
        }
        Relationships: []
      }
      whatsapp_purchase_outbox: {
        Row: {
          accepted_at: string | null
          amount: number
          attempts: number
          claim_token: string | null
          claimed_at: string | null
          click_id: string
          contact_key: string
          currency: string
          error_code: number | null
          error_subcode: number | null
          event_id: string
          event_time: string
          id: string
          next_attempt_at: string
          session_id: string
          state: string
        }
        Insert: {
          accepted_at?: string | null
          amount: number
          attempts?: number
          claim_token?: string | null
          claimed_at?: string | null
          click_id: string
          contact_key: string
          currency: string
          error_code?: number | null
          error_subcode?: number | null
          event_id: string
          event_time: string
          id?: string
          next_attempt_at?: string
          session_id: string
          state?: string
        }
        Update: {
          accepted_at?: string | null
          amount?: number
          attempts?: number
          claim_token?: string | null
          claimed_at?: string | null
          click_id?: string
          contact_key?: string
          currency?: string
          error_code?: number | null
          error_subcode?: number | null
          event_id?: string
          event_time?: string
          id?: string
          next_attempt_at?: string
          session_id?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_purchase_outbox_click_id_fkey"
            columns: ["click_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_ad_clicks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_purchase_outbox_contact_key_fkey"
            columns: ["contact_key"]
            isOneToOne: true
            referencedRelation: "whatsapp_first_paid"
            referencedColumns: ["contact_key"]
          },
        ]
      }
      zoom_revocations: {
        Row: {
          alerted_at: string | null
          attempts: number
          created_at: string
          done_at: string | null
          last_error: string | null
          meeting_id: string
          next_attempt_at: string
          reason: string | null
          session_id: string | null
          status: string
        }
        Insert: {
          alerted_at?: string | null
          attempts?: number
          created_at?: string
          done_at?: string | null
          last_error?: string | null
          meeting_id: string
          next_attempt_at?: string
          reason?: string | null
          session_id?: string | null
          status?: string
        }
        Update: {
          alerted_at?: string | null
          attempts?: number
          created_at?: string
          done_at?: string | null
          last_error?: string | null
          meeting_id?: string
          next_attempt_at?: string
          reason?: string | null
          session_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "zoom_revocations_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_growth_intelligence: { Args: never; Returns: Json }
      advance_wa_message_status: {
        Args: {
          p_code?: number
          p_error?: string
          p_id: string
          p_status: string
        }
        Returns: Json
      }
      award_referral_credit: {
        Args: { p_referee: string; p_session: string }
        Returns: Json
      }
      bind_session_ad_click: {
        Args: { p_phone: string; p_session: string }
        Returns: boolean
      }
      can_assignment_action: {
        Args: { p_action: string; p_role: string }
        Returns: boolean
      }
      capture_whatsapp_ad_click: {
        Args: {
          p_at: string
          p_click: string
          p_message_id: string
          p_phone: string
          p_phone_id: string
          p_waba: string
        }
        Returns: undefined
      }
      claim_crm_assistant_approval: {
        Args: { conversation: string; proposal_id: string }
        Returns: Json
      }
      claim_referral_code: { Args: { p_code: string }; Returns: Json }
      claim_session_confirmation: {
        Args: { p_revision: number; p_session: string }
        Returns: boolean
      }
      claim_whatsapp_purchase: {
        Args: never
        Returns: {
          accepted_at: string | null
          amount: number
          attempts: number
          claim_token: string | null
          claimed_at: string | null
          click_id: string
          contact_key: string
          currency: string
          error_code: number | null
          error_subcode: number | null
          event_id: string
          event_time: string
          id: string
          next_attempt_at: string
          session_id: string
          state: string
        }[]
        SetofOptions: {
          from: "*"
          to: "whatsapp_purchase_outbox"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      coordinate_session: {
        Args: {
          p_action: string
          p_actor: string
          p_at?: string
          p_revision: number
          p_session: string
        }
        Returns: Json
      }
      create_attributed_chat_session: {
        Args: {
          p_minutes: number
          p_note: string
          p_phone: string
          p_start: string
          p_student: string
          p_subject: string
          p_timezone?: string
        }
        Returns: Json
      }
      ctwa_contact_hash: { Args: { p_phone: string }; Returns: string }
      ctwa_record_first_paid: {
        Args: {
          p_amount: number
          p_at: string
          p_currency: string
          p_payment: string
          p_session: string
          p_student: string
        }
        Returns: undefined
      }
      current_assignment_role: { Args: { p_user?: string }; Returns: string }
      current_role_name: {
        Args: never
        Returns: Database["public"]["Enums"]["app_role"]
      }
      delete_my_account: { Args: never; Returns: undefined }
      emergency_reassign_tutor: {
        Args: {
          p_admin: string
          p_new_tutor: string
          p_session: string
          p_tutor_registrant?: string
          p_tutor_url?: string
        }
        Returns: Json
      }
      expire_tutor_offer: { Args: { p_session: string }; Returns: Json }
      icp_agent_health: { Args: never; Returns: Json }
      icp_claim_outreach: {
        Args: { queue_id: string }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          consent_marketing: boolean
          consent_recorded_at: string | null
          created_at: string
          dm_text: string
          email_text: string
          id: string
          last_error: string | null
          outreach_state: string
          prospect_id: string
          provider_message_id: string | null
          recipient_email: string | null
          subject: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "icp_outreach_queue"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      icp_upsert_prospect: {
        Args: { draft: Json; prospect: Json }
        Returns: Json
      }
      is_admin: { Args: never; Returns: boolean }
      is_tutor_of: { Args: { p_student: string }; Returns: boolean }
      maintain_whatsapp_conversions: { Args: never; Returns: undefined }
      observe_whatsapp_capture: {
        Args: { p_referral: boolean; p_waba: string }
        Returns: undefined
      }
      reconcile_schedule_delivery: { Args: { p_job: string }; Returns: Json }
      record_whatsapp_delivery: {
        Args: {
          p_at: string
          p_code?: number
          p_error?: string
          p_id: string
          p_phone: string
          p_recipient: string
          p_status: string
        }
        Returns: Json
      }
      register_push_token: {
        Args: { p_lang?: string; p_platform: string; p_token: string }
        Returns: undefined
      }
      shared_session: { Args: { p_token: string }; Returns: Json }
      unregister_push_token: { Args: { p_token: string }; Returns: undefined }
      whatsapp_conversion_action: {
        Args: {
          p_action: string
          p_actor: string
          p_confirm_seen?: boolean
          p_event?: string
          p_test_code?: string
        }
        Returns: Json
      }
      whatsapp_purchase_eligible: {
        Args: { p_event: string }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "student" | "tutor" | "admin"
      assignment_exception_state:
        | "NONE"
        | "MANUAL_REVIEW_REQUIRED"
        | "TUTOR_REASSIGNMENT_REQUIRED"
        | "REVISION_REQUESTED"
        | "REVISION_IN_PROGRESS"
        | "AWAITING_REVISION_QA"
        | "DISPUTED"
      assignment_file_classification:
        | "ORIGINAL_PRIVATE"
        | "PAYMENT_RECEIPT_PRIVATE"
        | "SANITIZED_PENDING_REVIEW"
        | "SANITIZED_APPROVED"
        | "QUARANTINED_UNSAFE"
      assignment_file_stage:
        | "INTAKE"
        | "SANITIZED_DERIVATIVE"
        | "PAYMENT_PROOF"
        | "SUBMISSION_DRAFT"
        | "SUBMISSION_FINAL"
        | "REVISION_SUBMISSION"
      assignment_kind: "assignment" | "capstone"
      assignment_lifecycle_state:
        | "INTAKE_IN_PROGRESS"
        | "AWAITING_ADMIN_ASSIGNMENT"
        | "TUTOR_OFFERED"
        | "PENDING_TUTOR_PRICE"
        | "ADMIN_PRICING_REVIEW"
        | "AWAITING_STUDENT_PAYMENT"
        | "IN_PROGRESS"
        | "AWAITING_ADMIN_QA"
        | "DELIVERED"
        | "CANCELLED"
      assignment_payment_state:
        | "UNPAID"
        | "LINK_SENT"
        | "PROOF_SUBMITTED"
        | "PROOF_REJECTED"
        | "VERIFIED"
        | "PARTIALLY_REFUNDED"
        | "REFUNDED"
      assignment_payout_state:
        | "NOT_ELIGIBLE"
        | "PENDING_ELIGIBILITY"
        | "AUTHORIZED"
        | "PAID_EXTERNALLY"
      assignment_qa_status: "NOT_STARTED" | "PENDING" | "APPROVED" | "REJECTED"
      assignment_service_type:
        | "TUTORING_GUIDANCE"
        | "FEEDBACK_REVIEW"
        | "PROOFREADING"
        | "CAPSTONE_MENTORSHIP"
      assignment_status:
        | "requested"
        | "assigned"
        | "in_progress"
        | "delivered"
        | "cancelled"
      lead_status: "new" | "contacted" | "trial" | "paid" | "lost"
      payment_status: "pending" | "paid" | "refunded" | "failed"
      session_status:
        | "requested"
        | "scheduled"
        | "completed"
        | "cancelled"
        | "no_show"
        | "needs_review"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["student", "tutor", "admin"],
      assignment_exception_state: [
        "NONE",
        "MANUAL_REVIEW_REQUIRED",
        "TUTOR_REASSIGNMENT_REQUIRED",
        "REVISION_REQUESTED",
        "REVISION_IN_PROGRESS",
        "AWAITING_REVISION_QA",
        "DISPUTED",
      ],
      assignment_file_classification: [
        "ORIGINAL_PRIVATE",
        "PAYMENT_RECEIPT_PRIVATE",
        "SANITIZED_PENDING_REVIEW",
        "SANITIZED_APPROVED",
        "QUARANTINED_UNSAFE",
      ],
      assignment_file_stage: [
        "INTAKE",
        "SANITIZED_DERIVATIVE",
        "PAYMENT_PROOF",
        "SUBMISSION_DRAFT",
        "SUBMISSION_FINAL",
        "REVISION_SUBMISSION",
      ],
      assignment_kind: ["assignment", "capstone"],
      assignment_lifecycle_state: [
        "INTAKE_IN_PROGRESS",
        "AWAITING_ADMIN_ASSIGNMENT",
        "TUTOR_OFFERED",
        "PENDING_TUTOR_PRICE",
        "ADMIN_PRICING_REVIEW",
        "AWAITING_STUDENT_PAYMENT",
        "IN_PROGRESS",
        "AWAITING_ADMIN_QA",
        "DELIVERED",
        "CANCELLED",
      ],
      assignment_payment_state: [
        "UNPAID",
        "LINK_SENT",
        "PROOF_SUBMITTED",
        "PROOF_REJECTED",
        "VERIFIED",
        "PARTIALLY_REFUNDED",
        "REFUNDED",
      ],
      assignment_payout_state: [
        "NOT_ELIGIBLE",
        "PENDING_ELIGIBILITY",
        "AUTHORIZED",
        "PAID_EXTERNALLY",
      ],
      assignment_qa_status: ["NOT_STARTED", "PENDING", "APPROVED", "REJECTED"],
      assignment_service_type: [
        "TUTORING_GUIDANCE",
        "FEEDBACK_REVIEW",
        "PROOFREADING",
        "CAPSTONE_MENTORSHIP",
      ],
      assignment_status: [
        "requested",
        "assigned",
        "in_progress",
        "delivered",
        "cancelled",
      ],
      lead_status: ["new", "contacted", "trial", "paid", "lost"],
      payment_status: ["pending", "paid", "refunded", "failed"],
      session_status: [
        "requested",
        "scheduled",
        "completed",
        "cancelled",
        "no_show",
        "needs_review",
      ],
    },
  },
} as const
