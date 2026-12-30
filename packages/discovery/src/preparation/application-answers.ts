import { createHash } from 'node:crypto';
import { prisma, type Prisma } from '@applypilot/database';
import {
  answerInputHash,
  buildCareerFacts,
  CandidateProfileInputSchema,
  MAX_ANSWER_INPUT_CHARS,
  type AnswerFact,
  type AnswerSnapshot,
  type QuestionInput,
} from '../index';
import { aiModel } from './ai';
import { PROFILE_ID } from './tailoring';
import { classifyApplicationQuestion } from '../application-question-policy';
import { WorkAuthorizationsSchema } from '../candidate-profile';
import { authorizationSuggestion } from '../form-mapping';
import {
  suggestCompensation,
  salarySuggestionForQuestion,
} from '../compensation-suggestion';

export async function loadAnswerContext(
  jobId: string,
  db: Prisma.TransactionClient = prisma
) {
  const [job, profile] = await Promise.all([
    db.jobPosting.findUnique({ where: { id: jobId } }),
    db.candidateProfile.findUnique({
      where: { id: PROFILE_ID },
      include: {
        experience: true,
        accomplishments: true,
        education: true,
        projects: true,
        certifications: true,
      },
    }),
  ]);
  if (!job) return { ok: false as const, status: 404, error: 'Job not found.' };
  if (!profile)
    return {
      ok: false as const,
      status: 422,
      error: 'Save a candidate profile first.',
    };
  const skills = CandidateProfileInputSchema.shape.skills.safeParse(
    profile.skills
  );
  const facts: AnswerFact[] = skills.success
    ? buildCareerFacts({
        ...profile,
        candidate: {
          name: profile.name,
          headline: profile.headline,
          location: profile.location,
          skills: skills.data,
        },
      }).facts.map(({ id, label, source, text }) => ({
        id,
        label,
        source,
        text,
      }))
    : [];
  if (profile.yearsOfExperience !== null)
    facts.push({
      id: 'profile:years',
      label: 'Total experience (self-reported)',
      source: 'CandidateProfile.yearsOfExperience',
      text: `${profile.yearsOfExperience} years of total professional experience`,
    });
  const description = job.description ?? '';
  const prefs = CandidateProfileInputSchema.shape.preferences.safeParse(
    profile.preferences
  );
  const compensation = suggestCompensation(
    job.metadata,
    prefs.success ? prefs.data.minimumBaseSalary : null
  );
  return {
    ok: true as const,
    input(question: QuestionInput) {
      // Manual declarations are not model inputs. Their validity depends on the
      // question and job, not on changes to unrelated career history or model.
      const narrative = question.mode === 'NARRATIVE';
      const category = classifyApplicationQuestion(question.question);
      const authorization =
        !narrative && ['WORK_AUTHORIZATION', 'SPONSORSHIP'].includes(category);
      const fact = authorization
        ? authorizationSuggestion(
            question.question,
            WorkAuthorizationsSchema.safeParse(profile.workAuthorizations)
              .data ?? []
          )
        : null;
      const snapshot: AnswerSnapshot = {
        question: {
          question: question.question,
          mode: question.mode,
          maxCharacters: question.maxCharacters,
        },
        job: {
          title: job.title,
          company: job.company,
          descriptionHash: createHash('sha256')
            .update(description)
            .digest('hex'),
          description: narrative ? description.slice(0, 40_000) : '',
        },
        facts: narrative ? facts : [],
        ...(authorization
          ? {
              authorizationSuggestion:
                fact === null
                  ? null
                  : fact
                    ? ('Yes' as const)
                    : ('No' as const),
            }
          : {}),
        ...(classifyApplicationQuestion(question.question) === 'COMPENSATION'
          ? {
              compensation: salarySuggestionForQuestion(
                compensation,
                question.question
              ),
              compensationEvidenceHash: createHash('sha256')
                .update(
                  JSON.stringify({
                    salary:
                      (job.metadata as { salary?: unknown } | null)?.salary ??
                      null,
                    min: job.salaryMinUsd,
                    max: job.salaryMaxUsd,
                  })
                )
                .digest('hex'),
            }
          : {}),
      };
      const model = narrative ? aiModel() : null;
      const prompt = JSON.stringify(snapshot);
      const issue = !narrative
        ? null
        : !skills.success
          ? 'Review and save candidate skills first.'
          : !facts.length
            ? 'Add candidate skills or structured career history first.'
            : prompt.length > MAX_ANSWER_INPUT_CHARS || facts.length > 1800
              ? 'Candidate evidence is too large; reduce saved history before generating.'
              : null;
      return {
        snapshot,
        model,
        prompt,
        issue,
        suggestion: snapshot.compensation ?? null,
        authorizationSuggestion: snapshot.authorizationSuggestion ?? null,
        inputHash: answerInputHash(snapshot, model),
      };
    },
  };
}
