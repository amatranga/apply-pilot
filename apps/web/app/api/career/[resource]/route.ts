import { NextResponse } from 'next/server';
import { prisma } from '@applypilot/database';
import { authorized } from '../../_lib/auth';
import { isResource, schemas, type Resource } from '../../_lib/career-schema';

export const runtime = 'nodejs';
const profileId = 'primary';
type Context = { params: Promise<{ resource: string }> };
const json = NextResponse.json;
async function guard(request: Request, context: Context) {
  if (!authorized(request))
    return { error: json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const { resource } = await context.params;
  if (!isResource(resource))
    return {
      error: json({ error: 'Unknown resource' }, { status: 404 }),
    } as const;
  if (
    !(await prisma.candidateProfile.findUnique({
      where: { id: profileId },
      select: { id: true },
    }))
  ) {
    return {
      error: json(
        { error: 'Save your candidate profile on the discovery page first.' },
        { status: 409 }
      ),
    } as const;
  }
  return { resource } as const;
}
async function list(resource: Resource) {
  switch (resource) {
    case 'experience':
      return prisma.workExperience.findMany({
        where: { profileId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
    case 'accomplishments':
      return prisma.accomplishment.findMany({
        where: { profileId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
    case 'education':
      return prisma.education.findMany({
        where: { profileId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
    case 'projects':
      return prisma.project.findMany({
        where: { profileId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
    case 'certifications':
      return prisma.certification.findMany({
        where: { profileId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
    case 'resumes':
      return prisma.resumeTemplate.findMany({
        where: { profileId },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      });
  }
}
export async function GET(request: Request, context: Context) {
  const result = await guard(request, context);
  if (result.error) return result.error;
  return json({ records: await list(result.resource) });
}
async function write(request: Request, context: Context, update: boolean) {
  const result = await guard(request, context);
  if (result.error) return result.error;
  const id = new URL(request.url).searchParams.get('id');
  if (update && !id) return json({ error: 'Missing id' }, { status: 400 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Malformed JSON' }, { status: 400 });
  }
  switch (result.resource) {
    case 'experience': {
      const parsed = schemas.experience.safeParse(body);
      if (!parsed.success)
        return json(
          { error: 'Invalid input', issues: parsed.error.flatten() },
          { status: 400 }
        );
      const data = parsed.data;
      if (!update)
        return json(
          {
            record: await prisma.workExperience.create({
              data: { ...data, profileId },
            }),
          },
          { status: 201 }
        );
      const changed = await prisma.workExperience.updateMany({
        where: { id: id!, profileId },
        data,
      });
      return changed.count
        ? json({ updated: true })
        : json({ error: 'Not found' }, { status: 404 });
    }
    case 'accomplishments': {
      const parsed = schemas.accomplishments.safeParse(body);
      if (!parsed.success)
        return json(
          { error: 'Invalid input', issues: parsed.error.flatten() },
          { status: 400 }
        );
      const data = parsed.data;
      if (
        !(await prisma.workExperience.findFirst({
          where: { id: data.workExperienceId, profileId },
        }))
      )
        return json({ error: 'Work experience not found' }, { status: 400 });
      if (!update)
        return json(
          {
            record: await prisma.accomplishment.create({
              data: { ...data, profileId },
            }),
          },
          { status: 201 }
        );
      const changed = await prisma.accomplishment.updateMany({
        where: { id: id!, profileId },
        data,
      });
      return changed.count
        ? json({ updated: true })
        : json({ error: 'Not found' }, { status: 404 });
    }
    case 'education': {
      const parsed = schemas.education.safeParse(body);
      if (!parsed.success)
        return json(
          { error: 'Invalid input', issues: parsed.error.flatten() },
          { status: 400 }
        );
      const data = parsed.data;
      if (!update)
        return json(
          {
            record: await prisma.education.create({
              data: { ...data, profileId },
            }),
          },
          { status: 201 }
        );
      const changed = await prisma.education.updateMany({
        where: { id: id!, profileId },
        data,
      });
      return changed.count
        ? json({ updated: true })
        : json({ error: 'Not found' }, { status: 404 });
    }
    case 'projects': {
      const parsed = schemas.projects.safeParse(body);
      if (!parsed.success)
        return json(
          { error: 'Invalid input', issues: parsed.error.flatten() },
          { status: 400 }
        );
      const data = parsed.data;
      if (!update)
        return json(
          {
            record: await prisma.project.create({
              data: { ...data, profileId },
            }),
          },
          { status: 201 }
        );
      const changed = await prisma.project.updateMany({
        where: { id: id!, profileId },
        data,
      });
      return changed.count
        ? json({ updated: true })
        : json({ error: 'Not found' }, { status: 404 });
    }
    case 'certifications': {
      const parsed = schemas.certifications.safeParse(body);
      if (!parsed.success)
        return json(
          { error: 'Invalid input', issues: parsed.error.flatten() },
          { status: 400 }
        );
      const data = parsed.data;
      if (!update)
        return json(
          {
            record: await prisma.certification.create({
              data: { ...data, profileId },
            }),
          },
          { status: 201 }
        );
      const changed = await prisma.certification.updateMany({
        where: { id: id!, profileId },
        data,
      });
      return changed.count
        ? json({ updated: true })
        : json({ error: 'Not found' }, { status: 404 });
    }
    case 'resumes': {
      const parsed = schemas.resumes.safeParse(body);
      if (!parsed.success)
        return json(
          { error: 'Invalid input', issues: parsed.error.flatten() },
          { status: 400 }
        );
      const data = parsed.data;
      if (!update)
        return json(
          {
            record: await prisma.resumeTemplate.create({
              data: { ...data, profileId },
            }),
          },
          { status: 201 }
        );
      const changed = await prisma.resumeTemplate.updateMany({
        where: { id: id!, profileId },
        data,
      });
      return changed.count
        ? json({ updated: true })
        : json({ error: 'Not found' }, { status: 404 });
    }
  }
}
export async function POST(request: Request, context: Context) {
  return write(request, context, false);
}
export async function PUT(request: Request, context: Context) {
  return write(request, context, true);
}
export async function DELETE(request: Request, context: Context) {
  const result = await guard(request, context);
  if (result.error) return result.error;
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return json({ error: 'Missing id' }, { status: 400 });
  const where = { id, profileId };
  let count: number;
  switch (result.resource) {
    case 'experience':
      count = (await prisma.workExperience.deleteMany({ where })).count;
      break;
    case 'accomplishments':
      count = (await prisma.accomplishment.deleteMany({ where })).count;
      break;
    case 'education':
      count = (await prisma.education.deleteMany({ where })).count;
      break;
    case 'projects':
      count = (await prisma.project.deleteMany({ where })).count;
      break;
    case 'certifications':
      count = (await prisma.certification.deleteMany({ where })).count;
      break;
    case 'resumes':
      count = (await prisma.resumeTemplate.deleteMany({ where })).count;
      break;
  }
  return count
    ? json({ deleted: true })
    : json({ error: 'Not found' }, { status: 404 });
}
