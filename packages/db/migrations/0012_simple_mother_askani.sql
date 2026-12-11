CREATE TABLE "face_liveness_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"session_id" uuid,
	"state" text DEFAULT 'creating' NOT NULL,
	"profile_version" integer NOT NULL,
	"bound_version" integer,
	"portrait_id" uuid,
	"consent_version" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "face_liveness_checks_session_id_unique" UNIQUE("session_id"),
	CONSTRAINT "face_state" CHECK ("face_liveness_checks"."state" in ('creating','pending','checking','passed','failed')),
	CONSTRAINT "face_profile_version" CHECK ("face_liveness_checks"."profile_version">=0),
	CONSTRAINT "face_passed_evidence" CHECK ("face_liveness_checks"."state"<>'passed' or ("face_liveness_checks"."portrait_id" is not null and "face_liveness_checks"."verified_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "face_liveness_checks" ADD CONSTRAINT "face_liveness_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "face_liveness_checks" ADD CONSTRAINT "face_liveness_checks_portrait_id_private_uploads_id_fk" FOREIGN KEY ("portrait_id") REFERENCES "public"."private_uploads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "face_owner_request_idx" ON "face_liveness_checks" USING btree ("user_id","request_id");--> statement-breakpoint
CREATE INDEX "face_created_idx" ON "face_liveness_checks" USING btree ("created_at");